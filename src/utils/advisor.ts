import { getModelProfiles } from './model/modelProfiles.js'
import { applyModelOverride } from './model/modelStrings.js'

export function getAdvisorModel(modelProfiles = getModelProfiles()): string | undefined {
  const { advisor } = modelProfiles
  if (advisor?.enabled === false) return undefined

  const model = process.env.CLAUDE_CODE_ADVISOR_MODEL?.trim() || advisor?.model
  return model ? applyModelOverride(model) : undefined
}

export function isAdvisorEnabled(): boolean {
  return !!getAdvisorModel()
}

// Advisor API calls go through query() directly (AdvisorTool.tsx:runAdvisorQuery).
