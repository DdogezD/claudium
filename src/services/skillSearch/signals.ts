/**
 * Signals that can trigger skill discovery.
 *
 * - 'user_message'    — the turn-0 user prompt (blocking, getTurnZeroSkillDiscovery)
 * - 'assistant_turn'  — an assistant turn (historical; replaced by prefetch)
 * - 'write_pivot'     — an inter-turn Edit/Write, gated via findWritePivot
 * - 'subagent_spawn'  — a subagent starting (collected post-tools)
 */
export type DiscoverySignalKind =
  | 'user_message'
  | 'assistant_turn'
  | 'write_pivot'
  | 'subagent_spawn'

export type DiscoverySignal = {
  kind: DiscoverySignalKind
  /** Source text/intent the discovery ran against, when available. */
  text?: string
  /** Number of messages considered for this signal. */
  messageCount?: number
}
