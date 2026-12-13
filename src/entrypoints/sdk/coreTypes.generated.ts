import type { MessageParam } from '@anthropic-ai/sdk/resources/messages/messages.mjs'
import type { PermissionUpdate } from '../../types/permissions.js'
import type { UUID } from 'crypto'

export type PermissionMode =
  | 'default'
  | 'acceptEdits'
  | 'bypassPermissions'
  | 'plan'

export type PermissionDecisionClassification =
  | 'user_temporary'
  | 'user_permanent'
  | 'user_reject'

export type ExitReason =
  | 'clear'
  | 'resume'
  | 'logout'
  | 'prompt_input_exit'
  | 'other'
  | 'bypass_permissions_disabled'

export type HookEvent =
  | 'PreToolUse'
  | 'PostToolUse'
  | 'PostToolUseFailure'
  | 'Notification'
  | 'UserPromptSubmit'
  | 'SessionStart'
  | 'SessionEnd'
  | 'Stop'
  | 'StopFailure'
  | 'SubagentStart'
  | 'SubagentStop'
  | 'PreCompact'
  | 'PostCompact'
  | 'PermissionRequest'
  | 'PermissionDenied'
  | 'Setup'
  | 'TeammateIdle'
  | 'TaskCreated'
  | 'TaskCompleted'
  | 'Elicitation'
  | 'ElicitationResult'
  | 'ConfigChange'
  | 'WorktreeCreate'
  | 'WorktreeRemove'
  | 'InstructionsLoaded'
  | 'CwdChanged'
  | 'FileChanged'

export type ModelUsage = {
  costUSD?: number
  inputTokens?: number
  outputTokens?: number
  cacheCreationInputTokens?: number
  cacheReadInputTokens?: number
  [key: string]: number | undefined
}

export type SDKStatus = 'compacting' | string | null

export type SDKBaseMessage = {
  type: string
  subtype?: string
  uuid?: string
  session_id?: string
  [key: string]: unknown
}

export type SDKAssistantMessage = SDKBaseMessage & {
  type: 'assistant'
  message?: { content?: unknown[] }
}

export type SDKAssistantMessageError = SDKBaseMessage & {
  type: 'assistant_error'
  message?: string
}

// Mirrors SDKPartialAssistantMessageSchema (coreSchemas.ts): a raw streaming
// event from the model, emitted as `stream_event`.
export type SDKPartialAssistantMessage = SDKBaseMessage & {
  type: 'stream_event'
  event?: unknown
  parent_tool_use_id?: string | null
  uuid?: string
  session_id?: string
}

export type SDKResultMessage = SDKBaseMessage & {
  type: 'result'
  is_error?: boolean
  result?: string
  duration_ms?: number
  total_cost_usd?: number
}

export type SDKStatusMessage = SDKBaseMessage & {
  type: 'status'
  status: SDKStatus
}

export type SDKSystemMessage = SDKBaseMessage & {
  type: 'system'
  content?: string
}

export type SDKCompactBoundaryMessage = SDKSystemMessage & {
  subtype: 'compact_boundary' | 'microcompact_boundary'
  compact_metadata: {
    trigger: 'manual' | 'auto'
    pre_tokens: number
    preserved_segment?: {
      head_uuid: UUID
      anchor_uuid: UUID
      tail_uuid: UUID
    }
  }
}

export type SDKStreamResetMessage = {
  type: 'system'
  subtype: 'stream_reset'
  request_id?: string
  reason: 'REASONING_LOOP'
  withdrawn_message_ids: string[]
  recovering: boolean
  session_id: string
  uuid: string
}

export type SDKToolProgressMessage = SDKBaseMessage & {
  type: 'tool_progress'
  data?: Record<string, unknown>
}

// Mirrors SDKPermissionDenialSchema (coreSchemas.ts): a record embedded in
// result messages' `permission_denials` array — not a standalone SDKMessage.
export type SDKPermissionDenial = {
  tool_name: string
  tool_use_id: string
  tool_input: Record<string, unknown>
}

// Mirrors SDKToolUseSummaryMessageSchema (coreSchemas.ts).
export type SDKToolUseSummaryMessage = SDKBaseMessage & {
  type: 'tool_use_summary'
  summary: string
  preceding_tool_use_ids: string[]
  uuid?: string
  session_id?: string
}

// Mirrors SDKRateLimitInfoSchema (coreSchemas.ts). Kept loose (string unions
// widened) so both header-derived and stubbed values assign cleanly.
export type SDKRateLimitInfo = {
  status?: 'allowed' | 'allowed_warning' | 'rejected'
  resetsAt?: number
  rateLimitType?: string
  utilization?: number
  overageStatus?: string
  overageResetsAt?: number
  overageDisabledReason?: string
  isUsingOverage?: boolean
  surpassedThreshold?: number
}

// Mirrors SDKAuthStatusMessageSchema (coreSchemas.ts).
export type SDKAuthStatusMessage = SDKBaseMessage & {
  type: 'auth_status'
  isAuthenticating: boolean
  output: string[]
  error?: string
  uuid?: string
  session_id?: string
}

// Mirrors SDKRateLimitEventSchema (coreSchemas.ts).
export type SDKRateLimitEvent = SDKBaseMessage & {
  type: 'rate_limit_event'
  rate_limit_info: SDKRateLimitInfo
  uuid?: string
  session_id?: string
}

// Mirrors SDKUserMessageSchema (coreSchemas.ts) + SDKUserMessageContentSchema:
// `message` is an API MessageParam; uuid/session_id/priority/timestamp are
// present on the wire and read by the CLI's streaming input path.
export type SDKUserMessage = SDKBaseMessage & {
  type: 'user'
  message: MessageParam
  parent_tool_use_id: string | null
  uuid?: UUID
  session_id?: string
  isSynthetic?: boolean
  tool_use_result?: unknown
  priority?: 'now' | 'next' | 'later'
  timestamp?: string
}

export type SDKUserMessageReplay = SDKUserMessage & {
  isReplay: true
}

export type SDKSessionInfo = {
  sessionId: string
  summary?: string
  cwd?: string
  createdAt?: string
  updatedAt?: string
}

export type PermissionResult =
  | {
      behavior: 'allow'
      updatedInput?: Record<string, unknown>
      updatedPermissions?: PermissionUpdate[]
      toolUseID?: string
      decisionClassification?: PermissionDecisionClassification
    }
  | {
      behavior: 'deny'
      message: string
      interrupt?: boolean
      toolUseID?: string
      decisionClassification?: PermissionDecisionClassification
    }
  | {
      behavior: 'ask'
      updatedInput?: Record<string, unknown>
      message?: string
      toolUseID?: string
    }

export type HookInput = {
  session_id?: string
  event?: HookEvent
  [key: string]: unknown
}

export type HookJSONOutput = {
  continue?: boolean
  stopReason?: string
  message?: string
  decision?: 'allow' | 'deny' | 'ask'
  [key: string]: unknown
}

export type SyncHookJSONOutput = HookJSONOutput

export type AsyncHookJSONOutput = HookJSONOutput & {
  waitMs?: number
}

export type SDKMessage =
  | SDKAssistantMessage
  | SDKAssistantMessageError
  | SDKCompactBoundaryMessage
  | SDKPartialAssistantMessage
  | SDKResultMessage
  | SDKStatusMessage
  | SDKSystemMessage
  | SDKStreamResetMessage
  | SDKToolProgressMessage
  | SDKToolUseSummaryMessage
  | SDKUserMessage
  | SDKUserMessageReplay
  | SDKAuthStatusMessage
  | SDKRateLimitEvent
