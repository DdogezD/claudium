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
import { modelSupportsStructuredOutputs } from '../../utils/betas.js'
import { getMainLoopModel, getSmallFastModel } from '../../utils/model/model.js'
import { asSystemPrompt } from '../../utils/systemPromptType.js'
import { isTeammate } from '../../utils/teammate.js'
import { queryModelWithoutStreaming } from '../api/claude.js'
import {
  completeGoal,
  DEFAULT_GOAL_MAX_CHECKS,
  getActiveGoal,
  getGoal,
  getGoalDisplayText,
  goalKindLabel,
  pauseGoal,
  recordGoalCheck,
  recordGoalContinuation,
  setGoalLastReason,
} from './goalState.js'
import { getSessionId } from '../../bootstrap/state.js'

// Generous budget: long-context sessions on custom providers (e.g. 700k+ tokens)
// regularly take longer than 30s for the checker turn to come back.
const GOAL_CHECK_TIMEOUT_MS = 90_000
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

function parseGoalCheckRecord(value: unknown): GoalCheckResult | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const record = value as Record<string, unknown>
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
 * Parse the checker's verdict. Non-Claude models (and third-party proxies
 * that ignore output_config.format) often wrap JSON in markdown fences or
 * add a sentence before/after it — extract the JSON object instead of
 * rejecting those responses as invalid.
 */
export function parseGoalCheckResponse(text: string): GoalCheckResult | null {
  const trimmed = text.trim()
  const direct = safeParseJSON(trimmed, false)
  if (direct !== null) {
    const parsed = parseGoalCheckRecord(direct)
    if (parsed) return parsed
  }

  // Strip markdown code fences if present.
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed)
  if (fenced?.[1]) {
    const inner = safeParseJSON(fenced[1].trim(), false)
    const parsed = parseGoalCheckRecord(inner)
    if (parsed) return parsed
  }

  // Fallback: scan for a balanced {...} object containing "ok".
  for (
    let start = trimmed.indexOf('{');
    start !== -1;
    start = trimmed.indexOf('{', start + 1)
  ) {
    let depth = 0
    let inString = false
    let escaped = false
    for (let i = start; i < trimmed.length; i++) {
      const ch = trimmed[i]!
      if (inString) {
        if (escaped) escaped = false
        else if (ch === '\\') escaped = true
        else if (ch === '"') inString = false
        continue
      }
      if (ch === '"') inString = true
      else if (ch === '{') depth++
      else if (ch === '}') {
        depth--
        if (depth === 0) {
          const candidate = safeParseJSON(trimmed.slice(start, i + 1), false)
          const parsed = parseGoalCheckRecord(candidate)
          if (parsed) return parsed
          break
        }
      }
    }
  }
  return null
}

/**
 * Resolve the model for the completion checker. Prefer the user's configured
 * small/fast model when it's a real provider model name; if the main session
 * model is a provider-prefixed custom model (e.g. qoder/kimi-...) and no
 * subagent small-fast model is configured, fall back to the main session model
 * so we don't send a Claude-specific model ID that the custom provider rejects.
 */
function resolveGoalCheckModel(): string {
  return getSmallFastModel() || getMainLoopModel()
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

  const model = resolveGoalCheckModel()
  // Only request strict json_schema output when the model supports Anthropic's
  // structured-outputs feature. Third-party providers (Kimi, DeepSeek, Qwen, …)
  // reject or misbehave on output_config.format; our parser extracts JSON from
  // fences/plain text for them.
  const outputFormat = modelSupportsStructuredOutputs(model)
    ? ({
        type: 'json_schema' as const,
        schema: {
          type: 'object',
          properties: {
            ok: { type: 'boolean' },
            reason: { type: 'string' },
          },
          required: ['ok'],
          additionalProperties: false,
        },
      } as const)
    : undefined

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
        model,
        toolChoice: undefined,
        isNonInteractiveSession: true,
        hasAppendSystemPrompt: false,
        agents: [],
        querySource: 'goal_check',
        mcpTools: [],
        skipCacheWrite: true,
        ...(outputFormat ? { outputFormat } : {}),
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

function goalKindName(goal: { kind?: 'goal' | 'plan' }): 'Goal' | 'Plan' {
  return goalKindLabel(goal) === 'plan' ? 'Plan' : 'Goal'
}

function limitReachedMessage(
  maxChecks: number,
  goal?: { kind?: 'goal' | 'plan' },
): SystemInformationalMessage {
  const name = goal ? goalKindName(goal) : 'Goal'
  return createSystemMessage(
    `${name} paused: reached the turn limit (${maxChecks} checks).`,
    'warning',
  )
}

function isUserStopReason(reason: unknown): boolean {
  // Only an explicit user stop (Esc / Ctrl+C aborts with 'user-cancel')
  // pauses the goal so it can be resumed with /goal resume. Submit-interrupts
  // ('interrupt' / 'send-now': a new prompt runs next) and backgrounding
  // ('background') keep it active.
  return reason === 'user-cancel'
}

/**
 * Pause an active goal because the user stopped the turn (Esc / Ctrl+C) and
 * return the notice to surface. Returns undefined when nothing paused (no
 * active goal, signal not aborted, or a non-stop abort reason), so the
 * query-level listener and the stop-hook abort path never duplicate the
 * notice.
 */
export function pauseGoalOnUserStop(
  sessionId: string = getSessionId(),
  signal?: AbortSignal,
): SystemInformationalMessage | undefined {
  if (!signal?.aborted || !isUserStopReason(signal.reason)) return undefined
  const paused = pauseGoal(sessionId, 'interrupted by user')
  if (!paused) return undefined
  return createSystemMessage(
    `${goalKindName(paused)} paused: interrupted by user. Run /goal resume to continue.`,
    'info',
  )
}

function abortOutcome(
  sessionId: string,
  signal?: AbortSignal,
): GoalStopCheckOutcome {
  // Backgrounding moves the turn to the background and submit-interrupts
  // continue with a new prompt — both keep the goal active for the next turn.
  const pauseMessage = pauseGoalOnUserStop(sessionId, signal)
  return {
    systemMessages: pauseMessage ? [pauseMessage] : [],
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
 * - User abort (Esc/Ctrl+C) / limit reached: pauses the goal so it can be
 *   resumed. Backgrounding keeps it active.
 * - Checker failure / timeout / unparseable response: pauses the goal — it
 *   cannot make progress without a verdict, so the UI must not claim it is
 *   still running.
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
      systemMessages: [
        limitReachedMessage(activeGoal.maxChecks, activeGoal),
      ],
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
    const detail = errorMessage(err)
    logForDebugging(`[goal] checker threw: ${detail}`)
    pauseGoal(sessionId, `check failed: ${detail}`)
    return {
      systemMessages: [
        createSystemMessage(
          `${goalKindName(checkedGoal)} paused: check failed (${detail}). Run /goal resume to continue.`,
          'warning',
        ),
      ],
    }
  }

  if (signal?.aborted) {
    return abortOutcome(sessionId, signal)
  }
  if (verdict.aborted) {
    // A timeout inside checkGoalCompletion arrives as an aborted verdict with
    // error set, or APIUserAbortError when the user cancelled. Only treat it
    // as user-abort when the user's signal actually fired; otherwise continue.
    if (signal?.aborted) return abortOutcome(sessionId, signal)
  }

  if (verdict.error) {
    pauseGoal(sessionId, `check unavailable: ${verdict.error}`)
    return {
      systemMessages: [
        createSystemMessage(
          `${goalKindName(checkedGoal)} paused: check unavailable (${verdict.error}). Run /goal resume to continue.`,
          'warning',
        ),
      ],
    }
  }

  if (verdict.ok) {
    if (verdict.reason !== undefined) {
      setGoalLastReason(sessionId, verdict.reason)
    }
    const completed = completeGoal(sessionId, verdict.reason)
    const metGoal = completed ?? checkedGoal
    return {
      systemMessages: [
        createSystemMessage(
          `${goalKindName(checkedGoal)} met: ${getGoalDisplayText(metGoal)}`,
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
      systemMessages: [
        limitReachedMessage(latestGoal.maxChecks, latestGoal),
      ],
    }
  }

  recordGoalContinuation(sessionId)
  const reason = verdict.reason?.trim() || 'The condition is not met yet.'
  setGoalLastReason(sessionId, reason)
  const blockingMessage = createUserMessage({
    content: `${goalKindName(latestGoal)} not met: ${getGoalDisplayText(latestGoal)}. ${reason} Continue working toward it.`,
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

export { DEFAULT_GOAL_MAX_CHECKS }
