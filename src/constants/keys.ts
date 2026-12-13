import { isEnvTruthy } from '../utils/envUtils.js'

// Read lazily so env overrides applied after module load are picked up.
export function getGrowthBookClientKey(): string {
  if (isEnvTruthy(process.env.CLAUDE_CODE_EXPERIMENTAL_BUILD)) {
    return 'sdk-yZQvlplybuXjYh6L'
  }

  return 'sdk-zAZezfDKGoZuXXKe'
}
