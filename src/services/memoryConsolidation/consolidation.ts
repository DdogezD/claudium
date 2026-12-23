// biome-ignore-all assist/source/organizeImports: ANT-ONLY import markers must not be reordered
// Memory consolidation. Runs the consolidation prompt as a forked subagent:
//   - Automatically from stopHooks when the time/session gates pass and
//     the user enabled auto memory consolidation.
//   - Manually from /memory ("Consolidate memories now"), which bypasses the
//     time/session gates but still honors the cross-process lock.
//
// Automatic gate order (cheapest first):
//   1. Time: hours since lastConsolidatedAt >= minHours (one stat)
//   2. Sessions: transcript count with mtime > lastConsolidatedAt >= minSessions
//   3. Lock: no other process mid-consolidation
//
// State is closure-scoped inside initMemoryConsolidation() rather than
// module-level (tests call it in beforeEach for a fresh closure).

import type { REPLHookContext } from '../../utils/hooks/postSamplingHooks.js'
import {
  type CacheSafeParams,
  createCacheSafeParams,
  getLastCacheSafeParams,
  runForkedAgent,
} from '../../utils/forkedAgent.js'
import {
  createUserMessage,
  createMemorySavedMessage,
} from '../../utils/messages.js'
import type { Message } from '../../types/message.js'
import { logForDebugging } from '../../utils/debug.js'
import type { ToolUseContext } from '../../Tool.js'

import { isAutoMemoryEnabled, getAutoMemPath } from '../../memdir/paths.js'
import { isMemoryConsolidationEnabled } from './config.js'
import { getProjectDir } from '../../utils/sessionStorage.js'
import {
  getOriginalCwd,
  getKairosActive,
  getIsRemoteMode,
  getSessionId,
} from '../../bootstrap/state.js'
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

const SESSION_SCAN_INTERVAL_MS = 10 * 60 * 1000

type ConsolidationScheduleConfig = {
  minHours: number
  minSessions: number
}

const DEFAULTS: ConsolidationScheduleConfig = {
  minHours: 24,
  minSessions: 5,
}

function getConfig(): ConsolidationScheduleConfig {
  return { ...DEFAULTS }
}

function isGateOpen(): boolean {
  if (getKairosActive()) return false
  if (getIsRemoteMode()) return false
  if (!isAutoMemoryEnabled()) return false
  return isMemoryConsolidationEnabled()
}

type AppendSystemMessageFn = NonNullable<ToolUseContext['appendSystemMessage']>

let runner:
  | ((
      context: REPLHookContext,
      appendSystemMessage?: AppendSystemMessageFn,
    ) => Promise<void>)
  | null = null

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
    if (
      appendSystemMessage &&
      isMemoryConsolidationTask(taskState) &&
      taskState.filesTouched.length > 0
    ) {
      appendSystemMessage({
        ...createMemorySavedMessage(taskState.filesTouched),
        verb: 'Improved',
      })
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
    // Rewind mtime so time-gate passes again. Scan throttle is the backoff.
    await rollbackConsolidationLock(priorMtime)
  }
}

/**
 * Call once at startup (from backgroundHousekeeping alongside
 * initExtractMemories), or per-test in beforeEach for a fresh closure.
 */
export function initMemoryConsolidation(): void {
  let lastSessionScanAt = 0

  runner = async function runAutoConsolidation(
    context,
    appendSystemMessage,
  ) {
    const cfg = getConfig()
    if (!isGateOpen()) return

    // --- Time gate ---
    let lastAt: number
    try {
      lastAt = await readLastConsolidatedAt()
    } catch (e: unknown) {
      logForDebugging(
        `[memoryConsolidation] readLastConsolidatedAt failed: ${(e as Error).message}`,
      )
      return
    }
    const hoursSince = (Date.now() - lastAt) / 3_600_000
    if (hoursSince < cfg.minHours) return

    // --- Scan throttle ---
    const sinceScanMs = Date.now() - lastSessionScanAt
    if (sinceScanMs < SESSION_SCAN_INTERVAL_MS) {
      logForDebugging(
        `[memoryConsolidation] scan throttle — time-gate passed but last scan was ${Math.round(sinceScanMs / 1000)}s ago`,
      )
      return
    }
    lastSessionScanAt = Date.now()

    // --- Session gate ---
    let sessionIds: string[]
    try {
      sessionIds = await listSessionsTouchedSince(lastAt)
    } catch (e: unknown) {
      logForDebugging(
        `[memoryConsolidation] listSessionsTouchedSince failed: ${(e as Error).message}`,
      )
      return
    }
    // Exclude the current session (its mtime is always recent).
    const currentSession = getSessionId()
    sessionIds = sessionIds.filter(id => id !== currentSession)
    if (sessionIds.length < cfg.minSessions) {
      logForDebugging(
        `[memoryConsolidation] skip — ${sessionIds.length} sessions since last consolidation, need ${cfg.minSessions}`,
      )
      return
    }

    // --- Lock ---
    let priorMtime: number | null
    try {
      priorMtime = await tryAcquireConsolidationLock()
    } catch (e: unknown) {
      logForDebugging(
        `[memoryConsolidation] lock acquire failed: ${(e as Error).message}`,
      )
      return
    }
    if (priorMtime === null) return

    logForDebugging(
      `[memoryConsolidation] firing — ${hoursSince.toFixed(1)}h since last, ${sessionIds.length} sessions to review`,
    )

    await runConsolidation({
      toolUseContext: context.toolUseContext,
      cacheSafeParams: createCacheSafeParams(context),
      sessionIds,
      priorMtime,
      appendSystemMessage,
    })
  }
}

/**
 * Entry point from stopHooks. No-op until initMemoryConsolidation() has been
 * called. Per-turn cost when enabled: one stat.
 */
export async function executeMemoryConsolidation(
  context: REPLHookContext,
  appendSystemMessage?: AppendSystemMessageFn,
): Promise<void> {
  await runner?.(context, appendSystemMessage)
}

/**
 * Manual trigger from /memory. Bypasses the enabled/time/session gates but
 * still requires the memory directory to be enabled and the lock to be free.
 * Returns a user-facing status string; the actual run happens in background.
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
