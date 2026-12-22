import { z } from 'zod/v4'
import {
  getIsNonInteractiveSession,
  getIsRemoteMode,
  getSessionId,
} from '../../bootstrap/state.js'
import type { Tool } from '../../Tool.js'
import { buildTool, type ToolDef } from '../../Tool.js'
import { lazySchema } from '../../utils/lazySchema.js'
import { getInitialSettings } from '../../utils/settings/settings.js'
import { setGoal } from '../../services/goal/goalState.js'
import { isTeammate } from '../../utils/teammate.js'
import {
  GOAL_CONDITION_MAX_LENGTH,
  PROPOSE_GOAL_TOOL_NAME,
} from './constants.js'
import { DESCRIPTION, PROMPT } from './prompt.js'

const conditionSchema = lazySchema(() =>
  z
    .string()
    .min(1)
    .max(GOAL_CONDITION_MAX_LENGTH)
    .describe(
      `The completion condition to propose, written so a separate evaluator can verify it from the conversation (e.g. "all tests in test/auth pass (bun test exits 0)"). At most ${GOAL_CONDITION_MAX_LENGTH} characters — the user must be able to read the whole condition in the approval dialog.`,
    ),
)

const askUserSchema = lazySchema(() =>
  z
    .boolean()
    .optional()
    .describe(
      "Whether to ask the user for approval before the goal is set. Defaults to true — an approval dialog is shown. Set false ONLY when the user's own words in this conversation stated this outcome as what they want; the goal is then set directly, with a visible notice in the transcript, and the user can clear it with /goal clear.",
    ),
)

const inputSchema = lazySchema(() =>
  z.strictObject({
    condition: conditionSchema(),
    ask_user: askUserSchema(),
  }),
)
type InputSchema = ReturnType<typeof inputSchema>

const outputSchema = lazySchema(() =>
  z.object({
    condition: z
      .string()
      .describe(
        'The condition shown to the user for approval, or set directly when ask_user was false',
      ),
    askUser: z
      .boolean()
      .describe(
        'Whether the user was asked for approval (true) or the goal was set directly (false)',
      ),
  }),
)
type OutputSchema = ReturnType<typeof outputSchema>
export type Output = z.infer<OutputSchema>

/**
 * Strip invisible characters and control characters, expand tabs to spaces,
 * then trim. Mirrors the approval dialog's canonicalized display text.
 */
export function canonicalizeGoalCondition(raw: string): string {
  return raw
    .replace(/\t/g, ' ')
    .replace(/[\u0000-\u001F\u007F]/g, '')
    // eslint-disable-next-line no-misleading-character-class -- explicit invisible codepoints
    .replace(/[\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g, '')
    .trim()
}

export function isProposeGoalEnabled(): boolean {
  if (getIsNonInteractiveSession() || getIsRemoteMode()) return false
  if (isTeammate()) return false
  return getInitialSettings().modelProposedGoals !== 'disabled'
}

export function shouldAskForGoalProposal(askUser: boolean | undefined): boolean {
  const setting = getInitialSettings().modelProposedGoals
  if (setting === 'disabled') return true
  if (setting === 'alwaysAsk') return true
  return askUser !== false
}

export const ProposeGoalTool: Tool<InputSchema, Output> = buildTool({
  name: PROPOSE_GOAL_TOOL_NAME,
  searchHint: 'propose a session goal condition for the user to approve with one keypress',
  maxResultSizeChars: 1000,
  async description() {
    return DESCRIPTION
  },
  async prompt() {
    return PROMPT
  },
  get inputSchema(): InputSchema {
    return inputSchema()
  },
  get outputSchema(): OutputSchema {
    return outputSchema()
  },
  userFacingName() {
    return PROPOSE_GOAL_TOOL_NAME
  },
  shouldDefer: true,
  isEnabled() {
    return isProposeGoalEnabled()
  },
  isConcurrencySafe() {
    return false
  },
  isReadOnly() {
    return true
  },
  toAutoClassifierInput(input) {
    return `ask_user=${input.ask_user !== false}: ${input.condition ?? ''}`
  },
  renderToolUseMessage(input) {
    if (!input.condition) return ''
    const condition =
      input.condition.length > 200
        ? `${input.condition.slice(0, 199)}…`
        : input.condition
    return `Propose goal: ${condition}`
  },
  async validateInput(input, context) {
    if (context.agentId) {
      return {
        result: false,
        message: 'ProposeGoal cannot be used in agent contexts',
        errorCode: 1,
      }
    }
    if (
      getIsNonInteractiveSession() ||
      getIsRemoteMode() ||
      isTeammate()
    ) {
      return {
        result: false,
        message:
          'Goal proposals are only available in interactive local sessions.',
        errorCode: 1,
      }
    }
    if (
      getInitialSettings().modelProposedGoals === 'disabled'
    ) {
      return {
        result: false,
        message:
          'The user has disabled model-proposed goals in their settings. Do not propose goals; the user can set one themselves with /goal.',
        errorCode: 1,
      }
    }
    if (
      context.getAppState().toolPermissionContext.mode === 'plan'
    ) {
      return {
        result: false,
        message:
          'Plan mode is active, so a goal cannot be proposed yet. Keep planning; propose the goal after the plan is approved.',
        errorCode: 1,
      }
    }
    const canonical = canonicalizeGoalCondition(input.condition)
    if (canonical === '') {
      return {
        result: false,
        message:
          'The goal condition is empty once whitespace and invisible characters are removed. Provide a visible condition.',
        errorCode: 1,
      }
    }
    if (canonical.length > GOAL_CONDITION_MAX_LENGTH) {
      return {
        result: false,
        message: `The goal condition exceeds ${GOAL_CONDITION_MAX_LENGTH} characters once canonicalized for display (tabs expand to spaces). Shorten the condition — the user must be able to read all of it in the approval dialog.`,
        errorCode: 1,
      }
    }
    if (canonical.toLowerCase() === 'clear') {
      return {
        result: false,
        message:
          'ProposeGoal only proposes a new goal; it cannot clear one. The user can clear an active goal with /goal clear.',
        errorCode: 1,
      }
    }
    return { result: true }
  },
  async checkPermissions(input) {
    const condition = canonicalizeGoalCondition(input.condition)
    if (!shouldAskForGoalProposal(input.ask_user)) {
      return {
        behavior: 'allow' as const,
        updatedInput: input,
      }
    }
    return {
      behavior: 'ask' as const,
      message: `Propose goal: ${condition}`,
      updatedInput: input,
    }
  },
  async call(input, _context, _canUseTool, _parentMessage, _onProgress) {
    const condition = canonicalizeGoalCondition(input.condition)
    const askUser = shouldAskForGoalProposal(input.ask_user)
    setGoal(condition, { sessionId: getSessionId() })
    return {
      data: {
        condition,
        askUser,
      },
    }
  },
  mapToolResultToToolResultBlockParam({ condition, askUser }, toolUseID) {
    const text = askUser
      ? `Goal set (approved by user): ${condition}. After each turn a separate check decides whether the condition is met; keep working until it is.`
      : `Goal set: ${condition}. After each turn a separate check decides whether the condition is met; keep working until it is.`
    return {
      type: 'tool_result',
      content: text,
      tool_use_id: toolUseID,
    }
  },
} satisfies ToolDef<InputSchema, Output>)
