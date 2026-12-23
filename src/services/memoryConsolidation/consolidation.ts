// Memory consolidation. Runs the consolidation prompt as a forked subagent
// when triggered manually from /memory ("Consolidate memories now"). The
// cross-process lock prevents overlapping runs.

import {
  type CacheSafeParams,
  getLastCacheSafeParams,
  runForkedAgent,
} from '../../utils/forkedAgent.js'
import {
  createUserMessage,
  createMemorySavedMessage,
  createSystemMessage,
} from '../../utils/messages.js'
import type { Message } from '../../types/message.js'
import { logForDebugging } from '../../utils/debug.js'
import type { ToolUseContext } from '../../Tool.js'

import { isAutoMemoryEnabled, getAutoMemPath } from '../../memdir/paths.js'
import { getProjectDir } from '../../utils/sessionStorage.js'
import { getOriginalCwd, getSessionId } from '../../bootstrap/state.js'
import { createAutoMemCanUseTool } from '../extractMemories/extractMemories.js'
import { buildConsolidationPrompt } from './consolidationPrompt.js'
import {
  readLastConsolidatedAt,
  listSessionsTouchedSince,
  tryAcquireConsolidationLock,
  rollbackConsolidationLock,
} from './consolidationLock.js'
import {
  registerMemoryConsolidationTask,
  addMemoryConsolidationTurn,
  completeMemoryConsolidationTask,
  failMemoryConsolidationTask,
  isMemoryConsolidationTask,
} from '../../tasks/MemoryConsolidationTask/MemoryConsolidationTask.js'
import { FILE_EDIT_TOOL_NAME } from '../../tools/FileEditTool/constants.js'
import { FILE_WRITE_TOOL_NAME } from '../../tools/FileWriteTool/prompt.js'
import { fetchSystemPromptParts } from '../../utils/queryContext.js'
import { asSystemPrompt } from '../../utils/systemPromptType.js'
import { getMessagesAfterCompactBoundary } from '../../utils/messages.js'

type AppendSystemMessageFn = NonNullable<ToolUseContext['appendSystemMessage']>

/**
 * Core execution: register the task, run the forked consolidation agent,
 * surface progress/completion. Caller must already hold the lock (or pass
 * priorMtime) and supply cache-safe params.
 */
async function runConsolidation(params: {
  toolUseContext: ToolUseContext
  cacheSafeParams: CacheSafeParams
  sessionIds: string[]
  priorMtime: number
  abortController?: AbortController
  appendSystemMessage?: AppendSystemMessageFn
}): Promise<void> {
  const {
    toolUseContext,
    cacheSafeParams,
    sessionIds,
    priorMtime,
    appendSystemMessage,
  } = params
  const abortController = params.abortController ?? new AbortController()
  const setAppState =
    toolUseContext.setAppStateForTasks ?? toolUseContext.setAppState
  const taskId = registerMemoryConsolidationTask(setAppState, {
    sessionsReviewing: sessionIds.length,
    priorMtime,
    abortController,
  })

  try {
    const memoryRoot = getAutoMemPath()
    const transcriptDir = getProjectDir(getOriginalCwd())
    const extra = `

**Tool constraints for this run:** Bash is restricted to read-only commands (\`ls\`, \`find\`, \`grep\`, \`cat\`, \`stat\`, \`wc\`, \`head\`, \`tail\`, and similar). Anything that writes, redirects to a file, or modifies state will be denied. Plan your exploration with this in mind — no need to probe.

Sessions since last consolidation (${sessionIds.length}):
${sessionIds.map(id => `- ${id}`).join('\n')}`
    const prompt = buildConsolidationPrompt(memoryRoot, transcriptDir, extra)

    const result = await runForkedAgent({
      promptMessages: [createUserMessage({ content: prompt })],
      cacheSafeParams,
      canUseTool: createAutoMemCanUseTool(memoryRoot),
      querySource: 'memory_consolidation',
      forkLabel: 'memory_consolidation',
      skipTranscript: true,
      overrides: { abortController },
      onMessage: makeConsolidationProgressWatcher(taskId, setAppState),
    })

    completeMemoryConsolidationTask(taskId, setAppState)
    // Inline completion summary in the main transcript (same surface as
    // extractMemories's "Saved N memories" message).
    const taskState = toolUseContext.getAppState().tasks?.[taskId]
    if (appendSystemMessage && isMemoryConsolidationTask(taskState)) {
      if (taskState.filesTouched.length > 0) {
        appendSystemMessage({
          ...createMemorySavedMessage(taskState.filesTouched),
          verb: 'Improved',
        })
      } else {
        appendSystemMessage(
          createSystemMessage(
            'Memory consolidation: no changes needed',
            'suggestion',
          ),
        )
      }
    }
    logForDebugging(
      `[memoryConsolidation] completed — cache: read=${result.totalUsage.cache_read_input_tokens} created=${result.totalUsage.cache_creation_input_tokens}`,
    )
  } catch (e: unknown) {
    // If the user killed from the bg-tasks dialog, MemoryConsolidationTask.kill
    // already aborted, rolled back the lock, and set status=killed. Don't
    // overwrite or double-rollback.
    if (abortController.signal.aborted) {
      logForDebugging('[memoryConsolidation] aborted by user')
      return
    }
    logForDebugging(
      `[memoryConsolidation] fork failed: ${(e as Error).message}`,
    )
    failMemoryConsolidationTask(taskId, setAppState)
    await rollbackConsolidationLock(priorMtime)
  }
}

/**
 * Manual trigger from /memory. Requires auto-memory to be enabled and the
 * cross-process lock to be free. Returns a user-facing status string; the
 * actual run happens in background.
 */
export async function startManualMemoryConsolidation(params: {
  toolUseContext: ToolUseContext
  appendSystemMessage?: AppendSystemMessageFn
}): Promise<string> {
  const { toolUseContext, appendSystemMessage } = params
  if (!isAutoMemoryEnabled()) {
    return 'Memory consolidation skipped: auto-memory is disabled.'
  }

  // Read the previous consolidation time BEFORE acquiring the lock, since
  // acquiring stamps the lock mtime to now.
  let lastAt = 0
  try {
    lastAt = await readLastConsolidatedAt()
  } catch {
    // best-effort
  }

  let priorMtime: number | null
  try {
    priorMtime = await tryAcquireConsolidationLock()
  } catch (e: unknown) {
    return `Memory consolidation failed to start: ${(e as Error).message}`
  }
  if (priorMtime === null) {
    return 'Memory consolidation is already running.'
  }

  let sessionIds: string[] = []
  try {
    const currentSession = getSessionId()
    sessionIds = (await listSessionsTouchedSince(lastAt)).filter(
      id => id !== currentSession,
    )
  } catch (e: unknown) {
    logForDebugging(
      `[memoryConsolidation] listSessionsTouchedSince failed: ${(e as Error).message}`,
    )
  }

  let cacheSafeParams: CacheSafeParams
  try {
    cacheSafeParams = await buildManualCacheSafeParams(toolUseContext)
  } catch (e: unknown) {
    await rollbackConsolidationLock(priorMtime)
    return `Memory consolidation failed to start: ${(e as Error).message}`
  }

  // Fire-and-forget; the task registry makes progress visible in the footer
  // and Shift+Down dialog.
  void runConsolidation({
    toolUseContext,
    cacheSafeParams,
    sessionIds,
    priorMtime,
    appendSystemMessage,
  })
  return 'Memory consolidation started.'
}

async function buildManualCacheSafeParams(
  context: ToolUseContext,
): Promise<CacheSafeParams> {
  const forkContextMessages = getMessagesAfterCompactBoundary(context.messages)
  const saved = getLastCacheSafeParams()
  if (saved) {
    return {
      systemPrompt: saved.systemPrompt,
      userContext: saved.userContext,
      systemContext: saved.systemContext,
      toolUseContext: context,
      forkContextMessages,
    }
  }
  const appState = context.getAppState()
  const { defaultSystemPrompt, userContext, systemContext } =
    await fetchSystemPromptParts({
      tools: context.options.tools,
      mainLoopModel: context.options.mainLoopModel,
      additionalWorkingDirectories: Array.from(
        appState.toolPermissionContext.additionalWorkingDirectories.keys(),
      ),
      mcpClients: context.options.mcpClients,
      customSystemPrompt: context.options.customSystemPrompt,
    })
  const systemPrompt = asSystemPrompt([
    ...(context.options.customSystemPrompt !== undefined
      ? [context.options.customSystemPrompt]
      : defaultSystemPrompt),
    ...(context.options.appendSystemPrompt
      ? [context.options.appendSystemPrompt]
      : []),
  ])
  return {
    systemPrompt,
    userContext,
    systemContext,
    toolUseContext: context,
    forkContextMessages,
  }
}

/**
 * Watch the forked agent's messages. For each assistant turn, extracts any
 * text blocks (the agent's reasoning/summary — what the user wants to see)
 * and collapses tool_use blocks to a count. Edit/Write file_paths are
 * collected for phase-flip + the inline completion message.
 */
function makeConsolidationProgressWatcher(
  taskId: string,
  setAppState: import('../../Task.js').SetAppState,
): (msg: Message) => void {
  return msg => {
    if (msg.type !== 'assistant') return
    let text = ''
    let toolUseCount = 0
    const touchedPaths: string[] = []
    for (const block of msg.message.content) {
      if (block.type === 'text') {
        text += block.text
      } else if (block.type === 'tool_use') {
        toolUseCount++
        if (
          block.name === FILE_EDIT_TOOL_NAME ||
          block.name === FILE_WRITE_TOOL_NAME
        ) {
          const input = block.input as { file_path?: unknown }
          if (typeof input.file_path === 'string') {
            touchedPaths.push(input.file_path)
          }
        }
      }
    }
    addMemoryConsolidationTurn(
      taskId,
      { text: text.trim(), toolUseCount },
      touchedPaths,
      setAppState,
    )
  }
}
