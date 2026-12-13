// Terminal and continue transitions produced by the query loop.
//
// `Terminal` is the value the query generator *returns* when it stops.
// `Continue` records why the loop decided to iterate again (stored on the
// cross-iteration State so tests can assert recovery paths fired). The `reason`
// literals below come from src/query.ts.

import type { RepetitionHit } from '../services/antiRepetition/types.js'

/**
 * How the query loop finished. Discriminated by `reason`.
 */
export type Terminal =
  | { reason: 'aborted_streaming' }
  | { reason: 'blocking_limit' }
  | { reason: 'image_error' }
  | { reason: 'model_error'; error: unknown }
  | { reason: 'repetition_loop'; code: RepetitionHit['code'] }
  | { reason: 'prompt_too_long' }
  | { reason: 'completed' }
  | { reason: 'stop_hook_prevented' }
  | { reason: 'aborted_tools' }
  | { reason: 'hook_stopped' }
  | { reason: 'max_turns'; turnCount: number }

/**
 * Why the loop continued to the next iteration. Discriminated by `reason`.
 */
export type Continue =
  | { reason: 'anti_rep_recovery'; attempt: number }
  | { reason: 'collapse_drain_retry'; committed: number }
  | { reason: 'reactive_compact_retry' }
  | { reason: 'max_output_tokens_escalate' }
  | { reason: 'max_output_tokens_recovery'; attempt: number }
  | { reason: 'stop_hook_blocking' }
  | { reason: 'token_budget_continuation' }
  | { reason: 'next_turn' }
