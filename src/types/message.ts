// Central message type definitions.
//
// This module is imported type-only by ~150 files across the source tree.
// It is the single source of truth for the shape of every message that flows
// through the query loop, the transcript, and the UI renderers.

import type { UUID } from 'crypto'
import type { APIError } from '@anthropic-ai/sdk'
import type {
  ContentBlockParam,
  ToolUseBlock as SDKToolUseBlock,
} from '@anthropic-ai/sdk/resources/index.mjs'
import type {
  BetaContentBlock,
  BetaMessage,
  BetaRawMessageStreamEvent,
  BetaToolUseBlock,
} from '@anthropic-ai/sdk/resources/beta/messages/messages.mjs'
import type { PermissionMode } from './permissions.js'
import type { HookProgress } from './hooks.js'
import type { Progress } from '../Tool.js'
import type { Attachment } from '../utils/attachments.js'

// ---------------------------------------------------------------------------
// Small shared unions / helpers
// ---------------------------------------------------------------------------

/**
 * Where a user message came from.
 * - undefined (i.e. absent) == a human typing at the keyboard.
 * - `human` is the explicit equivalent of "no origin".
 */
export type MessageOrigin =
  | { kind: 'human' }
  | { kind: 'task-notification' }
  | { kind: 'coordinator' }
  | { kind: 'channel'; server: string }

/** Direction for partial compaction (`/compact from` vs `/compact up_to`). */
export type PartialCompactDirection = 'from' | 'up_to'

/** Severity attached to informational system messages. */
export type SystemMessageLevel = 'info' | 'warning' | 'error' | 'suggestion'

/**
 * Machine-readable assistant error code. Mirrors the SDK
 * `SDKAssistantMessageErrorSchema` string enum (the generated type of the same
 * name is an object message shape, not the error code).
 */
export type AssistantMessageError =
  | 'authentication_failed'
  | 'billing_error'
  | 'rate_limit'
  | 'invalid_request'
  | 'server_error'
  | 'unknown'
  | 'max_output_tokens'

/** Per-hook timing/description captured for stop-hook summaries. */
export type StopHookInfo = {
  command: string
  promptText?: string
  durationMs?: number
}

/** Metadata attached to a compact-boundary system message. */
export type CompactMetadata = {
  trigger: 'manual' | 'auto'
  preTokens: number
  userContext?: string
  messagesSummarized?: number
  preservedSegment?: {
    headUuid: UUID
    anchorUuid: UUID
    tailUuid: UUID
  }
  /** Tool names discovered before compaction, carried across the boundary. */
  preCompactDiscoveredTools?: string[]
}

/**
 * Re-export of the SDK's tool_use block so consumers that import it from the
 * message module share the exact SDK shape.
 */
export type ToolUseBlock = SDKToolUseBlock

// ---------------------------------------------------------------------------
// Conversation messages
// ---------------------------------------------------------------------------

export type UserMessage = {
  type: 'user'
  message: {
    role: 'user'
    content: string | ContentBlockParam[]
  }
  uuid: UUID
  timestamp: string
  isMeta?: true
  isVisibleInTranscriptOnly?: true
  isVirtual?: true
  isCompactSummary?: true
  summarizeMetadata?: {
    messagesSummarized: number
    userContext?: string
    direction?: PartialCompactDirection
  }
  /** Structured tool output (the tool's native `Output`), never sent to model. */
  toolUseResult?: unknown
  /** MCP protocol metadata forwarded to SDK consumers. */
  mcpMeta?: {
    _meta?: Record<string, unknown>
    structuredContent?: Record<string, unknown>
  }
  imagePasteIds?: number[]
  sourceToolAssistantUUID?: UUID
  /** Tags transient tool-result messages to the tool_use that produced them. */
  sourceToolUseID?: string
  permissionMode?: PermissionMode
  origin?: MessageOrigin
  /** Plan text promoted onto the message for ExitPlanMode rendering. */
  planContent?: string
}

export type AssistantMessage = {
  type: 'assistant'
  uuid: UUID
  timestamp: string
  message: BetaMessage
  isMeta?: boolean
  isVirtual?: boolean
  requestId?: string
  /** Machine-readable error code for synthetic API-error messages. */
  apiError?: string
  error?: AssistantMessageError
  errorDetails?: string
  isApiErrorMessage?: boolean
  advisorModel?: string
  research?: unknown
}

export type ProgressMessage<P extends Progress = Progress> = {
  type: 'progress'
  data: P
  toolUseID: string
  parentToolUseID: string
  uuid: UUID
  timestamp: string
}

export type AttachmentMessage<A extends Attachment = Attachment> = {
  type: 'attachment'
  attachment: A
  uuid: UUID
  timestamp: string
}

// ---------------------------------------------------------------------------
// System messages
// ---------------------------------------------------------------------------

/**
 * Fields shared by every system message.
 *
 * `content`, `level`, `isMeta` and `toolUseID` are present on the base so that
 * generic consumers (e.g. SystemTextMessage) can access them after narrowing
 * only part of the discriminated union. Variants that always carry a value
 * redeclare it as required.
 */
type SystemMessageBase = {
  type: 'system'
  uuid: UUID
  timestamp: string
  isMeta?: boolean
  content?: string
  level?: SystemMessageLevel
  toolUseID?: string
}

export type SystemInformationalMessage = SystemMessageBase & {
  subtype: 'informational'
  content: string
  level: SystemMessageLevel
  toolUseID?: string
  preventContinuation?: boolean
}

export type SystemPermissionRetryMessage = SystemMessageBase & {
  subtype: 'permission_retry'
  content: string
  commands: string[]
  level: 'info'
}

export type SystemBridgeStatusMessage = SystemMessageBase & {
  subtype: 'bridge_status'
  content: string
  url: string
  upgradeNudge?: string
}

export type SystemScheduledTaskFireMessage = SystemMessageBase & {
  subtype: 'scheduled_task_fire'
  content: string
}

export type SystemStopHookSummaryMessage = SystemMessageBase & {
  subtype: 'stop_hook_summary'
  hookCount: number
  hookInfos: StopHookInfo[]
  hookErrors: string[]
  preventedContinuation: boolean
  stopReason: string | undefined
  hasOutput: boolean
  level: SystemMessageLevel
  toolUseID?: string
  /** Present for non-stop hooks (e.g. PreToolUse) rendered as a child line. */
  hookLabel?: string
  totalDurationMs?: number
}

export type SystemTurnDurationMessage = SystemMessageBase & {
  subtype: 'turn_duration'
  durationMs: number
  budgetTokens?: number
  budgetLimit?: number
  budgetNudges?: number
  messageCount?: number
}

export type SystemAwaySummaryMessage = SystemMessageBase & {
  subtype: 'away_summary'
  content: string
}

export type SystemMemorySavedMessage = SystemMessageBase & {
  subtype: 'memory_saved'
  writtenPaths: string[]
  /** Overrides the default "Saved" verb (e.g. "Improved"). */
  verb?: string
  /** Number of written paths that came from team memory (TEAMMEM only). */
  teamCount?: number
}

export type SystemAgentsKilledMessage = SystemMessageBase & {
  subtype: 'agents_killed'
}

export type SystemApiMetricsMessage = SystemMessageBase & {
  subtype: 'api_metrics'
  ttftMs: number
  otps: number
  isP50?: boolean
  hookDurationMs?: number
  turnDurationMs?: number
  toolDurationMs?: number
  classifierDurationMs?: number
  toolCount?: number
  hookCount?: number
  classifierCount?: number
  configWriteCount?: number
}

export type SystemLocalCommandMessage = SystemMessageBase & {
  subtype: 'local_command'
  content: string
  level: 'info'
}

export type SystemCompactBoundaryMessage = SystemMessageBase & {
  subtype: 'compact_boundary'
  content: string
  level: 'info'
  compactMetadata: CompactMetadata
  logicalParentUuid?: UUID
}

export type SystemMicrocompactBoundaryMessage = SystemMessageBase & {
  subtype: 'microcompact_boundary'
  content: string
  level: 'info'
  microcompactMetadata: {
    trigger: 'auto'
    preTokens: number
    tokensSaved: number
    compactedToolIds: string[]
    clearedAttachmentUUIDs: string[]
  }
}

export type SystemFileSnapshotMessage = SystemMessageBase & {
  subtype: 'file_snapshot'
  content: string
  level: 'info'
  isMeta: true
  snapshotFiles: Array<{
    key: string
    path: string
    content: string
  }>
}

export type SystemThinkingMessage = SystemMessageBase & {
  subtype: 'thinking'
  content: string
  timestamp: string
  uuid: UUID
}

export type SystemAPIErrorMessage = SystemMessageBase & {
  subtype: 'api_error'
  level: 'error'
  cause?: Error
  error: APIError
  retryInMs: number
  retryAttempt: number
  maxRetries: number
}

export type SystemMessage =
  | SystemInformationalMessage
  | SystemPermissionRetryMessage
  | SystemBridgeStatusMessage
  | SystemScheduledTaskFireMessage
  | SystemStopHookSummaryMessage
  | SystemTurnDurationMessage
  | SystemAwaySummaryMessage
  | SystemMemorySavedMessage
  | SystemAgentsKilledMessage
  | SystemApiMetricsMessage
  | SystemLocalCommandMessage
  | SystemCompactBoundaryMessage
  | SystemMicrocompactBoundaryMessage
  | SystemFileSnapshotMessage
  | SystemThinkingMessage
  | SystemAPIErrorMessage

// ---------------------------------------------------------------------------
// Message unions
// ---------------------------------------------------------------------------

/** Union of every message that can be persisted in a conversation. */
export type Message =
  | UserMessage
  | AssistantMessage
  | ProgressMessage
  | AttachmentMessage
  | SystemMessage

/** A user message whose text content has been normalized into blocks. */
export type NormalizedUserMessage = Omit<UserMessage, 'message'> & {
  message: {
    role: 'user'
    content: ContentBlockParam[]
  }
}

/** An assistant message whose content has been split into individual blocks. */
export type NormalizedAssistantMessage<
  C extends BetaContentBlock = BetaContentBlock,
> = Omit<AssistantMessage, 'message'> & {
  message: Omit<BetaMessage, 'content'> & {
    content: C[]
  }
}

/** Union of every message after normalization (one content block per message). */
export type NormalizedMessage =
  | NormalizedUserMessage
  | NormalizedAssistantMessage
  | AttachmentMessage
  | ProgressMessage
  | SystemMessage

/** Messages produced by hook execution: attachments plus progress updates. */
export type HookResultMessage =
  | AttachmentMessage
  | ProgressMessage<HookProgress>

// ---------------------------------------------------------------------------
// Renderable (grouped / collapsed) messages
// ---------------------------------------------------------------------------

/** Consecutive identical tool uses collapsed into a single render unit. */
export type GroupedToolUseMessage = {
  type: 'grouped_tool_use'
  toolName: string
  messages: NormalizedAssistantMessage<BetaToolUseBlock>[]
  results: NormalizedUserMessage[]
  displayMessage: NormalizedAssistantMessage<BetaToolUseBlock>
  /** Synthetic id: `grouped-${firstMsg.uuid}` (not a crypto UUID). */
  uuid: string
  timestamp: string
  messageId: string
}

/** A message that may participate in a collapsed read/search group. */
export type CollapsibleMessage =
  | NormalizedAssistantMessage
  | NormalizedUserMessage
  | GroupedToolUseMessage

/** Consecutive Read/Search operations collapsed into a single render unit. */
export type CollapsedReadSearchGroup = {
  type: 'collapsed_read_search'
  searchCount: number
  readCount: number
  listCount: number
  replCount: number
  memorySearchCount: number
  memoryReadCount: number
  memoryWriteCount: number
  readFilePaths: string[]
  searchArgs: string[]
  latestDisplayHint: string | undefined
  messages: CollapsibleMessage[]
  displayMessage: CollapsibleMessage
  uuid: UUID
  timestamp: string
  // TEAMMEM-only counts
  teamMemorySearchCount?: number
  teamMemoryReadCount?: number
  teamMemoryWriteCount?: number
  // MCP tool calls
  mcpCallCount?: number
  mcpServerNames?: string[]
  // Fullscreen-only bash/git summaries
  bashCount?: number
  gitOpBashCount?: number
  commits?: { sha: string; kind: 'committed' | 'amended' | 'cherry-picked' }[]
  pushes?: { branch: string }[]
  branches?: { ref: string; action: 'merged' | 'rebased' }[]
  prs?: {
    number: number
    url?: string
    action: 'created' | 'edited' | 'merged' | 'commented' | 'closed' | 'ready'
  }[]
  // Absorbed hook timing
  hookTotalMs?: number
  hookCount?: number
  hookInfos?: StopHookInfo[]
  // Absorbed relevant_memories attachments
  relevantMemories?: { path: string; content: string; mtimeMs: number }[]
}

/** Union of every message the UI transcript can render. */
export type RenderableMessage =
  | NormalizedUserMessage
  | AssistantMessage
  | AttachmentMessage
  | SystemMessage
  | GroupedToolUseMessage
  | CollapsedReadSearchGroup

// ---------------------------------------------------------------------------
// Streaming helpers
// ---------------------------------------------------------------------------

/** Withdraws a previously-emitted message from the transcript. */
export type TombstoneMessage = {
  type: 'tombstone'
  message: Message
}

/** A raw SDK stream event, optionally carrying time-to-first-token. */
export type StreamEvent = {
  type: 'stream_event'
  event: BetaRawMessageStreamEvent
  ttftMs?: number
  session_id?: string
  parent_tool_use_id?: string | null
  uuid?: string
}

/** Marks the start of a new model request (clears stream mode in the UI). */
export type RequestStartEvent = {
  type: 'stream_request_start'
}

/** Summarizes the tool calls a turn just made (SDK-only surface). */
export type ToolUseSummaryMessage = {
  type: 'tool_use_summary'
  summary: string
  precedingToolUseIds: string[]
  uuid: UUID
  timestamp: string
}
