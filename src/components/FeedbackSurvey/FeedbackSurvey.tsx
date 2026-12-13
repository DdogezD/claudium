import React from 'react'
import type { FeedbackSurveyResponse } from './utils.js'

/**
 * Transcript-sharing response emitted by the feedback survey's transcript
 * prompt. Mirrors the full implementation (src was trimmed to a stub).
 */
export type TranscriptShareResponse = 'yes' | 'no' | 'dont_ask_again'

// The full feedback-survey UI is trimmed in this build. Keep the public prop
// shape so REPL and SkillImprovementSurvey call sites type-check.
type Props = {
  state: 'closed' | 'open' | 'thanks' | 'transcript_prompt' | 'submitting' | 'submitted'
  lastResponse: FeedbackSurveyResponse | null
  handleSelect: (selected: FeedbackSurveyResponse) => void
  handleTranscriptSelect?: (selected: TranscriptShareResponse) => void
  inputValue: string
  setInputValue: (value: string) => void
  onRequestFeedback?: () => void
  message?: string
}

export function FeedbackSurvey(_props: Props): React.ReactNode {
  return null
}
