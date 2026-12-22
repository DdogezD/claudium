import { APIUserAbortError } from '@anthropic-ai/sdk'
import {
  getEmptyToolPermissionContext,
  type ToolUseContext,
} from '../../Tool.js'
import type { QuerySource } from '../../constants/querySource.js'
import type { Message, SystemInformationalMessage } from '../../types/message.js'
import { createCombinedAbortSignal } from '../../utils/combinedAbortSignal.js'
import { logForDebugging } from '../../utils/debug.js'
import { errorMessage } from '../../utils/errors.js'
import { safeParseJSON } from '../../utils/json.js'
import {
  createSystemMessage,
  createUserMessage,
  extractTextContent,
  getAssistantMessageText,
  getUserMessageText,
} from '../../utils/messages.js'
import { getSmallFastModel } from '../../utils/model/model.js'
import { asSystemPrompt } from '../../utils/systemPromptType.js'
import { isTeammate } from '../../utils/teammate.js'
import { queryModelWithoutStreaming } from '../api/claude.js'
import {
  completeGoal,
  DEFAULT_GOAL_MAX_CHECKS,
  getActiveGoal,
  getGoal,
  pauseGoal,
  recordGoalCheck,
  recordGoalContinuation,
} from './goalState.js'
import { getSessionId } from '../../bootstrap/state.js'

const GOAL_CHECK_TIMEOUT_MS = 30_000
const RECENT_MESSAGE_WINDOW = 20
const MAX_MESSAGE_CHARS = 2_000
const MAX_TRANSCRIPT_CHARS = 12_000

const GOAL_CHECK_SYSTEM_PROMPT = `You are checking whether a completion condition for a coding task has been met.

Evaluate the condition strictly based on the conversation transcript. The condition is met only when the transcript shows it is satisfied. Do not assume work was done if it is not shown.

Your response must be a JSON object matching one of these schemas:
1. If the condition is met, return: {"ok": true}
2. If the condition is not met, return: {"ok": false, "reason": "A short explanation of what is still missing and the next step to take"}`

export type GoalCheckResult = {
  ok: boolean
  reason?: string
  error?: string
  aborted?: boolean
}

export type GoalChecker = (params: {
  condition: string
  messages: readonly Message[]
  signal?: AbortSignal
}) => Promise<GoalCheckResult>

function summarizeMessage(message: Message): { role: string; text: string } | null {
  if (message.type === 'assistant') {
    const text = getAssistantMessageText(message)
    if (text) return { role: 'Assistant', text }
    return null
  }
  if (message.type === 'user') {
    const text = getUserMessageText(message)
    if (text) return { role: 'User', text }
    return null
  }
  return null
}

function buildTranscript(messages: readonly Message[]): string {
  const recent = messages.slice(-RECENT_MESSAGE_WINDOW)
  const lines: string[] = []
  for (const message of recent) {
    const summary = summarizeMessage(message)
    if (!summary) continue
    const trimmed = summary.text.trim()
    if (!trimmed) continue
    const truncated =
      trimmed.length > MAX_MESSAGE_CHARS
        ? `${trimmed.slice(0, MAX_MESSAGE_CHARS)}…`
        : trimmed
    lines.push(`${summary.role}: ${truncated}`)
  }
  const transcript = lines.join('\n\n')
  if (transcript.length > MAX_TRANSCRIPT_CHARS) {
    return transcript.slice(-MAX_TRANSCRIPT_CHARS)
  }
  return transcript || '(No recent conversation content.)'
}

export function buildGoalCheckPrompt(
  condition: string,
  messages: readonly Message[],
): string {
  return `Goal condition:
${condition}

Recent conversation:
${buildTranscript(messages)}

Is the goal condition met?`
}

function parseGoalCheckResponse(text: string): GoalCheckResult | null {
  const json = safeParseJSON(text, false)
  if (!json || typeof json !== 'object' || Array.isArray(json)) return null
  const record = json as Record<string, unknown>
  if (typeof record.ok !== 'boolean') return null
  const reason =
    typeof record.reason === 'string' && record.reason.trim()
      ? record.reason.trim()
      : undefined
  if (record.ok) {
    return reason ? { ok: true, reason } : { ok: true }
  }
  return { ok: false, reason: reason ?? 'The condition is not met yet.' }
}

/**
 * Runs an independent small-model check to decide whether the goal condition
 * has been satisfied by the conversation so far.
 */
export async function checkGoalCompletion({
  condition,
  messages,
  signal,
}: {
  condition: string
  messages: readonly Message[]
  signal?: AbortSignal
}): Promise<GoalCheckResult> {
  if (signal?.aborted) {
    return { ok: false, error: 'aborted', aborted: true }
  }

  const { signal: combinedSignal, cleanup } = createCombinedAbortSignal(
    signal,
    { timeoutMs: GOAL_CHECK_TIMEOUT_MS },
  )

  try {
    const response = await queryModelWithoutStreaming({
      messages: [
        createUserMessage({
          content: buildGoalCheckPrompt(condition, messages),
        }),
      ],
      systemPrompt: asSystemPrompt([GOAL_CHECK_SYSTEM_PROMPT]),
      thinkingConfig: { type: 'disabled' as const },
      tools: [],
      signal: combinedSignal,
      options: {
        getToolPermissionContext: async () => getEmptyToolPermissionContext(),
        model: getSmallFastModel(),
        toolChoice: undefined,
        isNonInteractiveSession: true,
        hasAppendSystemPrompt: false,
        agents: [],
        querySource: 'goal_check',
        mcpTools: [],
        skipCacheWrite: true,
        outputFormat: {
          type: 'json_schema',
          schema: {
            type: 'object',
            properties: {
              ok: { type: 'boolean' },
              reason: { type: 'string' },
            },
            required: ['ok'],
            additionalProperties: false,
          },
        },
      },
    })

    if (signal?.aborted) {
      return { ok: false, error: 'aborted', aborted: true }
    }
    if (combinedSignal.aborted) {
      return { ok: false, error: 'Goal check timed out' }
    }
    if (response.isApiErrorMessage) {
      return {
        ok: false,
        error:
          getAssistantMessageText(response) ?? 'Goal check API request failed',
      }
    }

    const content = extractTextContent(response.message.content).trim()
    const parsed = parseGoalCheckResponse(content)
    if (!parsed) {
      logForDebugging(
        `[goal] unable to parse goal check response: ${content}`,
      )
      return { ok: false, error: 'Goal check returned an invalid response' }
    }
    return parsed
  } catch (err) {
    if (signal?.aborted || err instanceof APIUserAbortError) {
      if (signal?.aborted) {
        return { ok: false, error: 'aborted', aborted: true }
      }
      return { ok: false, error: 'Goal check timed out' }
    }
    const message = errorMessage(err)
    logForDebugging(`[goal] goal check failed: ${message}`)
    return { ok: false, error: message }
  } finally {
    cleanup()
  }
}

export type GoalStopCheckOutcome = {
  /** System messages to yield into the conversation/UI. */
  systemMessages: SystemInformationalMessage[]
  /** Meta user message that blocks the stop and feeds guidance to the model. */
  blockingMessage?: Message
  preventContinuation?: boolean
}

export type RunGoalStopCheckOptions = {
  messages: readonly Message[]
  signal?: AbortSignal
  sessionId?: string
  checker?: GoalChecker
}

function pausedMessage(condition: string): SystemInformationalMessage {
  return createSystemMessage(
    `Goal paused: ${condition} (stopped by user).`,
    'warning',
  )
}

function limitReachedMessage(maxChecks: number): SystemInformationalMessage {
  return createSystemMessage(
    `Goal paused: reached the turn limit (${maxChecks} checks).`,
    'warning',
  )
}

function abortOutcome(
  sessionId: string,
  signal?: AbortSignal,
): GoalStopCheckOutcome {
  // Backgrounding (Ctrl+B) is not a user stop; keep the goal active.
  if (signal?.reason === 'background') {
    return { systemMessages: [] }
  }
  const paused = pauseGoal(sessionId, 'Stopped by user')
  return {
    systemMessages: paused ? [pausedMessage(paused.condition)] : [],
    preventContinuation: true,
  }
}

/**
 * Goal handling for the main-session Stop path.
 *
 * - No goal: returns immediately (existing Stop hook behavior is untouched).
 * - Goal met: marks it completed and emits a system message, allowing stop.
 * - Goal not met: emits a meta user message that blocks stop and gives the
 *   model guidance for the next turn.
 * - Limit reached / user abort / checker failure: pauses or skips without
 *   blocking, preventing runaway continuation loops.
 */
export async function runGoalStopCheck({
  messages,
  signal,
  sessionId = getSessionId(),
  checker = checkGoalCompletion,
}: RunGoalStopCheckOptions): Promise<GoalStopCheckOutcome> {
  const activeGoal = getActiveGoal(sessionId)

  if (!activeGoal) {
    return { systemMessages: [] }
  }

  if (signal?.aborted) {
    return abortOutcome(sessionId, signal)
  }

  if (activeGoal.checks >= activeGoal.maxChecks) {
    pauseGoal(
      sessionId,
      `reached the turn limit (${activeGoal.maxChecks} checks)`,
    )
    return {
      systemMessages: [limitReachedMessage(activeGoal.maxChecks)],
    }
  }

  const checkedGoal = recordGoalCheck(sessionId) ?? activeGoal

  let verdict: GoalCheckResult
  try {
    verdict = await checker({
      condition: checkedGoal.condition,
      messages,
      ...(signal ? { signal } : {}),
    })
  } catch (err) {
    if (signal?.aborted) {
      return abortOutcome(sessionId, signal)
    }
    logForDebugging(`[goal] checker threw: ${errorMessage(err)}`)
    return {
      systemMessages: [
        createSystemMessage(
          `Goal check failed: ${errorMessage(err)}`,
          'warning',
        ),
      ],
    }
  }

  if (signal?.aborted) {
    return abortOutcome(sessionId, signal)
  }
  if (verdict.aborted) {
    return abortOutcome(sessionId)
  }

  if (verdict.error) {
    return {
      systemMessages: [
        createSystemMessage(`Goal check failed: ${verdict.error}`, 'warning'),
      ],
    }
  }

  if (verdict.ok) {
    const completed = completeGoal(sessionId, verdict.reason)
    return {
      systemMessages: [
        createSystemMessage(
          `Goal met: ${completed?.condition ?? checkedGoal.condition}`,
          'info',
        ),
      ],
    }
  }

  // Not met: enforce the check/continuation limit before continuing.
  const latestGoal = getGoal(sessionId) ?? checkedGoal
  if (latestGoal.checks >= latestGoal.maxChecks) {
    pauseGoal(
      sessionId,
      `reached the turn limit (${latestGoal.maxChecks} checks)`,
    )
    return {
      systemMessages: [limitReachedMessage(latestGoal.maxChecks)],
    }
  }

  recordGoalContinuation(sessionId)
  const reason = verdict.reason?.trim() || 'The condition is not met yet.'
  const blockingMessage = createUserMessage({
    content: `Goal not met: ${latestGoal.condition}. ${reason} Continue working toward it.`,
    isMeta: true,
  })

  return {
    systemMessages: [],
    blockingMessage,
  }
}

/**
 * Whether a query belongs to the top-level session that owns goals.
 * Subagents and swarm teammates must never trigger the main-session goal.
 */
export function isGoalEligibleQuery(
  querySource: QuerySource,
  agentId: string | undefined,
): boolean {
  if (agentId) return false
  if (isTeammate()) return false
  return (
    querySource === 'sdk' || querySource.startsWith('repl_main_thread')
  )
}

/**
 * Pauses an active goal when the main-session query is aborted by the user.
 * Returns a user-facing system message if the goal transitioned to paused.
 * Backgrounding (Ctrl+B / abort reason 'background') is not a user stop and
 * is intentionally excluded.
 */
export function pauseGoalOnAbort({
  sessionId = getSessionId(),
  signal,
}: {
  sessionId?: string
  signal?: AbortSignal
} = {}): SystemInformationalMessage | undefined {
  if (!signal?.aborted) {
    return undefined
  }
  if (signal.reason === 'background') {
    return undefined
  }
  const paused = pauseGoal(sessionId, 'Stopped by user')
  return paused ? pausedMessage(paused.condition) : undefined
}

export { DEFAULT_GOAL_MAX_CHECKS }
