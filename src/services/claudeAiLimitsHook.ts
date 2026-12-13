import type { ClaudeAiLimits } from './claudeAiLimits.js'

export function useClaudeAiLimits(): ClaudeAiLimits {
  return {
    status: 'allowed',
    unifiedRateLimitFallbackAvailable: false,
    isUsingOverage: false,
  }
}
