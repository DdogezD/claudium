import type { Message } from 'src/types/message.js'
import type { TranscriptShareResponse } from './FeedbackSurvey.js'
import type { FeedbackSurveyState } from './useFeedbackSurvey.js'
import type { FeedbackSurveyResponse } from './utils.js'

type Options = { enabled?: boolean }

export type MemorySurveyResult = {
  state: FeedbackSurveyState
  lastResponse: FeedbackSurveyResponse | null
  handleSelect: (selected: FeedbackSurveyResponse) => boolean
  handleTranscriptSelect: (selected: TranscriptShareResponse) => void
}

// Memory survey is trimmed in this build; the hook never opens. The return
// shape matches the full implementation so REPL call sites type-check.
export function useMemorySurvey(
  _messages?: readonly Message[],
  _isLoading?: boolean,
  _hasActivePrompt?: boolean,
  _options?: Options,
): MemorySurveyResult {
  return {
    state: 'closed' as const,
    lastResponse: null,
    handleSelect: () => false,
    handleTranscriptSelect: () => {},
  }
}
