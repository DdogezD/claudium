// Guest-pass referral helpers.
//
// OAuth / billing has been stripped from this build, so there is no cached
// referrer reward and credit amounts are not rendered. The signatures are kept
// so dependent UI (LogoV2 guest-passes feed) compiles unchanged.

/**
 * Reward amount (in major currency units) for the current referrer, from the
 * cached eligibility response. Always null in this build.
 */
export function getCachedReferrerReward(): number | null {
  return null
}

/**
 * Format a credit amount for display (e.g. "20"). Returns an empty string in
 * this build since referral credits are not offered.
 */
export function formatCreditAmount(_amount: number): string {
  return ''
}
