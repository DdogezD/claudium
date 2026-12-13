/**
 * Rate-limit / overage stubs. This build talks to user-configured endpoints
 * rather than the Claude.ai subscription service, so the limit machinery never
 * runs. The shapes are kept so callers that read header-derived status compile
 * and degrade gracefully.
 */

export type OverageDisabledReason =
  | 'out_of_credits'
  | 'overage_not_provisioned'
  | 'org_level_disabled'
  | 'org_level_disabled_until'
  | 'seat_tier_level_disabled'
  | 'member_level_disabled'
  | 'seat_tier_zero_credit_limit'
  | 'group_zero_credit_limit'
  | 'member_zero_credit_limit'
  | 'org_service_level_disabled'
  | 'org_service_zero_credit_limit'
  | 'no_limits_configured'
  | 'unknown'

export interface ClaudeAiLimits {
  status: 'allowed' | 'allowed_warning' | 'rejected'
  unifiedRateLimitFallbackAvailable: boolean
  isUsingOverage: boolean
  resetsAt?: number
  rateLimitType?: string
  overageStatus?: string
  overageResetsAt?: number
  overageDisabledReason?: OverageDisabledReason
}

export function useClaudeAiLimits(): ClaudeAiLimits {
  return {
    status: 'allowed',
    unifiedRateLimitFallbackAvailable: false,
    isUsingOverage: false,
  }
}
export function getRateLimitErrorMessage(..._args: unknown[]): string {
  return ''
}
export function isExtraUsageAllowed(): boolean {
  return false
}
export function getRawUtilization(): Record<string, unknown> {
  return {}
}
export const currentLimits: { isUsingOverage: boolean } = {
  isUsingOverage: false,
}
export function extractQuotaStatusFromError(): null {
  return null
}
export function extractQuotaStatusFromHeaders(): null {
  return null
}
export function getClaudeAiLimits(): ClaudeAiLimits {
  return {
    status: 'allowed',
    unifiedRateLimitFallbackAvailable: false,
    isUsingOverage: false,
  }
}
export function getRateLimitWarning(): null {
  return null
}
export function getUsingOverageText(): null {
  return null
}
export const statusListeners: Set<(limits: ClaudeAiLimits) => void> = new Set()
export async function checkQuotaStatus(): Promise<void> {}
