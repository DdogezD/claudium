import React from 'react'

type Props = {
  skillName: string
  updates: ReadonlyArray<{ change: string }>
  onSelect: (option: 'good' | 'dismissed') => void
  inputValue: string
  setInputValue: (value: string) => void
}

// Survey view is trimmed in this build; keep the prop shape so
// SkillImprovementSurvey type-checks.
export function FeedbackSurveyView(_props: Props): React.ReactNode {
  return null
}

// Whether a raw input value is a valid survey response (digit). The full
// implementation inspects the last char; the stub only needs the signature.
export function isValidResponseInput(_input: string): boolean {
  return false
}
