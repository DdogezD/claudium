import { useAppState } from '../state/AppState.js'
import {
  getDefaultMainLoopModelSetting,
  getMainLoopModelSetting,
  type ModelName,
  parseUserSpecifiedModel,
} from '../utils/model/model.js'
import { isModelAllowed } from '../utils/model/modelAllowlist.js'

// The value of the selector is a full model name that can be used directly in
// API calls. Use this over getMainLoopModel() when the component needs to
// update upon a model config change.
export function useMainLoopModel(): ModelName {
  const mainLoopModel = useAppState(s => s.mainLoopModel)
  const mainLoopModelForSession = useAppState(s => s.mainLoopModelForSession)
  useAppState(s => s.settings.modelProfiles)

  const appStateModel = mainLoopModelForSession ?? mainLoopModel
  const specified = appStateModel ?? getMainLoopModelSetting() ?? null

  // Match the allowlist gate in getUserSpecifiedModelSetting()
  const model = parseUserSpecifiedModel(
    specified && isModelAllowed(specified)
      ? specified
      : getDefaultMainLoopModelSetting() ?? '',
  )
  return model
}
