import type { EffortLevel } from '../effort.js'

export type AntModel = {
  alias: string
  model: string
  label: string
  description?: string
  defaultEffortValue?: number
  defaultEffortLevel?: EffortLevel
  contextWindow?: number
  defaultMaxTokens?: number
  upperMaxTokensLimit?: number
  /** Model defaults to adaptive thinking and rejects `thinking: { type: 'disabled' }`. */
  alwaysOnThinking?: boolean
}

/**
 * Ant-only model overrides are not available in external builds, so this
 * always resolves to undefined.
 */
export function resolveAntModel(
  _model: string | undefined,
): AntModel | undefined {
  return undefined
}
