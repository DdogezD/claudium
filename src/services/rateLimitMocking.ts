export function shouldProcessRateLimits(_isSubscriber?: boolean) {
  return false
}

export function isMockRateLimitError() {
  return false
}

export function getMockRateLimitHeaders() {
  return {}
}

export function checkMockRateLimitError() {
  return null
}
