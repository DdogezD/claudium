import type { Message } from 'src/types/message.js'
import type { TranscriptShareResponse } from './FeedbackSurvey.js'
import type { FeedbackSurveyResponse } from './utils.js'

export type FeedbackSurveyState =
  | 'closed'
  | 'open'
  | 'thanks'
  | 'transcript_prompt'
  | 'submitting'
  | 'submitted'

export type FeedbackSurveyResult = {
  state: FeedbackSurveyState
  lastResponse: FeedbackSurveyResponse | null
  // Returns true when the transcript-sharing prompt was shown.
  handleSelect: (selected: FeedbackSurveyResponse) => boolean
  handleTranscriptSelect: (selected: TranscriptShareResponse) => void
}

// Feedback survey is trimmed in this build; the hook never opens. The return
// shape matches the full implementation so REPL call sites type-check.
export function useFeedbackSurvey(
  _messages?: readonly Message[],
  _isLoading?: boolean,
  _submitCount?: number,
  _type?: string,
  _hasActivePrompt?: boolean,
): FeedbackSurveyResult {
  return {
    state: 'closed' as const,
    lastResponse: null,
    handleSelect: () => false,
    handleTranscriptSelect: () => {},
  }
}
