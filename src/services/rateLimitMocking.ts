export function shouldProcessRateLimits(_isSubscriber?: boolean) {
  return false
}

export function isMockRateLimitError(_error?: unknown) {
  return false
}

export function getMockRateLimitHeaders() {
  return {}
}

export function checkMockRateLimitError() {
  return null
}
