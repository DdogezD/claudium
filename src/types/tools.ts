// Centralized tool progress payload types.
//
// Each tool emits progress through `onProgress` (see `ToolCallProgress` in
// Tool.ts) and its UI renderers consume the same payload. Living here rather
// than next to each tool avoids import cycles: Tool.ts imports these types,
// while every tool imports them back from this module.
//
// This module must NOT import `src/Tool.ts` — Tool.ts imports from here.
// Message/ID types are safe: they have no runtime dependency on Tool.ts and
// are imported type-only, so the erased import never forms a runtime cycle.

import type { AgentId } from './ids.js'
import type {
  NormalizedAssistantMessage,
  NormalizedUserMessage,
} from './message.js'

/**
 * Progress tick for a running Bash command.
 *
 * Emitted once per poll tick by the shared shell poller. `totalLines` is an
 * estimate extrapolated from the tail sample when the output is truncated
 * (`totalBytes` is only reported for an incomplete/truncated read).
 */
export type BashProgress = {
  type: 'bash_progress'
  /** Tail of the output, suitable for inline display. */
  output: string
  /** Full accumulated output (may be truncated on disk for large results). */
  fullOutput: string
  elapsedTimeSeconds: number
  totalLines: number
  totalBytes?: number
  taskId?: string
  timeoutMs?: number
}

/**
 * Progress tick for a running PowerShell command. Mirrors `BashProgress`; the
 * two share the `ShellProgress` union consumed by the shell progress UI.
 */
export type PowerShellProgress = {
  type: 'powershell_progress'
  output: string
  fullOutput: string
  elapsedTimeSeconds: number
  totalLines: number
  totalBytes: number
  taskId?: string
  timeoutMs?: number
}

/**
 * Shell progress shared by both shell backends (Bash and PowerShell). AgentTool
 * forwards sub-agent shell ticks as this union so the SDK receives tool_progress
 * events for either backend.
 */
export type ShellProgress = BashProgress | PowerShellProgress

/**
 * Progress from a sub-agent. Carries the normalized conversation message the
 * agent is currently processing, plus the originating prompt and agent id so
 * the UI can render the live transcript.
 */
export type AgentToolProgress = {
  type: 'agent_progress'
  message: NormalizedAssistantMessage | NormalizedUserMessage
  /** Original prompt; only populated on the first progress message. */
  prompt: string
  agentId: AgentId
}

/**
 * Progress from a forked skill execution. Same shape as `AgentToolProgress`
 * but with `skill_progress` as the discriminant.
 */
export type SkillToolProgress = {
  type: 'skill_progress'
  message: NormalizedAssistantMessage | NormalizedUserMessage
  /** Expanded skill prompt. */
  prompt: string
  agentId: AgentId
}

/**
 * Progress from an MCP tool call. All lifecycle phases share one payload shape
 * (rather than a discriminated union on `status`) because the UI destructures
 * the optional `progress`/`total`/`progressMessage` fields without narrowing.
 */
export type MCPProgress = {
  type: 'mcp_progress'
  status: 'started' | 'completed' | 'failed' | 'progress'
  serverName: string
  toolName: string
  /** Wall-clock duration, set on `completed` and `failed`. */
  elapsedTimeMs?: number
  /** Current progress value from the MCP `notifications/progress` message. */
  progress?: number
  /** Total progress value, when the server supplies one. */
  total?: number
  /** Human-readable progress message from the server. */
  progressMessage?: string
}

/**
 * Progress emitted while streaming a WebSearch query. Either a new query was
 * issued (`query_update`) or a batch of results landed
 * (`search_results_received`).
 */
export type WebSearchProgress =
  | {
      type: 'query_update'
      query: string
    }
  | {
      type: 'search_results_received'
      resultCount: number
      query: string
    }

/**
 * Progress from TaskOutputTool while it blocks waiting for a background task
 * to finish.
 */
export type TaskOutputProgress = {
  type: 'waiting_for_task'
  taskDescription: string
  taskType: string
}

/**
 * Progress from the REPL tool as it dispatches an inner tool call. Emitted
 * with `phase: 'start'` before the inner call runs and `'end'` once it
 * settles; the collapsed read/search UI reads `toolInput` for a live hint.
 */
export type REPLToolProgress = {
  type: 'repl_tool_call'
  phase: 'start' | 'end'
  toolName: string
  /** Raw input for the inner tool call (shape depends on the inner tool). */
  toolInput: unknown
}

/**
 * A single workflow state delta surfaced on the SDK `task_progress` event.
 *
 * Consumers upsert each delta by `${type}:${index}` and then group by
 * `phaseIndex` to rebuild the workflow phase tree. `type` is the entry kind
 * (e.g. a phase or agent node), while the remaining fields vary by kind; they
 * are intentionally left open here so new entry kinds can be added without
 * widening the tool-progress discriminant.
 */
export type SdkWorkflowProgress = {
  type: 'workflow_progress'
  /** Entry kind within the workflow (e.g. phase/agent node). */
  kind: string
  /** Stable index of the entry within its kind; part of the upsert key. */
  index: number
  /** Phase this entry belongs to; used to group the phase tree. */
  phaseIndex: number
  /** Kind-specific payload (shape depends on `kind`). */
  data?: unknown
}

/** Union of every tool-emitted progress payload. */
export type ToolProgressData =
  | AgentToolProgress
  | BashProgress
  | MCPProgress
  | SkillToolProgress
  | WebSearchProgress
  | ShellProgress
  | SdkWorkflowProgress
  | PowerShellProgress
  | REPLToolProgress
  | TaskOutputProgress
