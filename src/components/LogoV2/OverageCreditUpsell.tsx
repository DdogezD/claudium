import React from 'react'

/**
 * Stub: the overage credit upsell UI was stripped from this snapshot. The
 * eligibility hook always returns false, so this is never actually rendered,
 * but CondensedLogo still passes layout props.
 */
export function OverageCreditUpsell(_props: {
  maxWidth?: number
  twoLine?: boolean
}) { return null }
export function isEligibleForOverageCreditGrant() { return false }
export function shouldShowOverageCreditUpsell() { return false }
export function incrementOverageCreditUpsellSeenCount() {}
export function useShowOverageCreditUpsell() { return false }
