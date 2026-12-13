export type AntiRepetitionConfig = {
  enabled: boolean
  autoResume: boolean
  maxRecoveries: number
  maxCyclePeriod: number
  cycleMinChars: number
  lineRepeatedMinChars: number
  lineCoverageMin: number
  lineConcentrationMin: number
}

export type RepetitionHit = {
  code: 'REASONING_LOOP'
  rule: 'trailing-cycle' | 'phrase-pool'
  observedChars: number
  repeatedChars: number
  stats?: {
    period?: number
    eligibleLines?: number
    uniqueLines?: number
    coverage?: number
    concentration?: number
    uniqueRatio?: number
  }
}

export type RepetitionSseEvent = {
  type: string
  index?: number
  content_block?: { type: string }
  // Structurally widened so the SDK's `BetaRawMessageStreamEvent` unions are
  // assignable: content-block deltas carry `type`/`thinking`/`text`, while
  // message deltas carry `stop_reason` (plus container/stop_sequence). The
  // detector only ever reads `type`/`thinking`/`text`.
  delta?: {
    type?: string
    thinking?: string
    text?: string
    stop_reason?: unknown
  }
}
