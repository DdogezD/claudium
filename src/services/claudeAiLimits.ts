/**
 * Rate-limit / overage stubs. This build talks to user-configured endpoints
 * rather than the Claude.ai subscription service, so the limit machinery never
 * runs. The shapes are kept so callers that read header-derived status compile
 * and degrade gracefully.
 */

import type { APIError } from '@anthropic-ai/sdk'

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
  utilization?: number
  overageStatus?: string
  overageResetsAt?: number
  overageDisabledReason?: OverageDisabledReason
  surpassedThreshold?: number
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
export interface RawUtilizationWindow {
  utilization: number
  resets_at: number
}

export interface RawUtilization {
  five_hour?: RawUtilizationWindow
  seven_day?: RawUtilizationWindow
}

export function getRawUtilization(): RawUtilization {
  return {}
}
export const currentLimits: { isUsingOverage: boolean } = {
  isUsingOverage: false,
}
// Parameter signatures mirror the real implementation so header/error call
// sites in claude.ts compile; the stubs never inspect their arguments.
export function extractQuotaStatusFromError(_error: APIError): void {}
export function extractQuotaStatusFromHeaders(
  _headers: globalThis.Headers,
): void {}
export function getClaudeAiLimits(): ClaudeAiLimits {
  return {
    status: 'allowed',
    unifiedRateLimitFallbackAvailable: false,
    isUsingOverage: false,
  }
}
export function getRateLimitWarning(
  _limits: ClaudeAiLimits,
  _model: string,
): string | null {
  return null
}
export function getUsingOverageText(_limits: ClaudeAiLimits): string | null {
  return null
}
export const statusListeners: Set<(limits: ClaudeAiLimits) => void> = new Set()
export async function checkQuotaStatus(): Promise<void> {}
