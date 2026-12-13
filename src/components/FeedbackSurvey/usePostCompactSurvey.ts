import type { Message } from 'src/types/message.js'
import type { FeedbackSurveyState } from './useFeedbackSurvey.js'
import type { FeedbackSurveyResponse } from './utils.js'

type Options = { enabled?: boolean }

export type PostCompactSurveyResult = {
  state: FeedbackSurveyState
  lastResponse: FeedbackSurveyResponse | null
  handleSelect: (selected: FeedbackSurveyResponse) => boolean
}

// Post-compact survey is trimmed in this build; the hook never opens. The
// return shape matches the full implementation so REPL call sites type-check.
export function usePostCompactSurvey(
  _messages?: readonly Message[],
  _isLoading?: boolean,
  _hasActivePrompt?: boolean,
  _options?: Options,
): PostCompactSurveyResult {
  return {
    state: 'closed' as const,
    lastResponse: null,
    handleSelect: () => false,
  }
}
