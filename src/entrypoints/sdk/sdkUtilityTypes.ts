import type { BetaUsage } from '@anthropic-ai/sdk/resources/beta/messages/messages.mjs'

/**
 * `BetaUsage` with every nullable/optional field stripped to its non-null
 * form. The API returns `null` for fields that were not populated on a given
 * turn (e.g. cache stats on the first request); internally we always want a
 * concrete value so arithmetic and telemetry don't need null guards.
 *
 * Note: `cache_deleted_input_tokens` is intentionally excluded — it only
 * exists in some builds (behind `CACHED_MICROCOMPACT`) and is accessed through
 * explicit casts so dead-code elimination can strip it from external builds.
 */
export type NonNullableUsage = {
  [K in keyof BetaUsage]-?: NonNullable<BetaUsage[K]>
}
