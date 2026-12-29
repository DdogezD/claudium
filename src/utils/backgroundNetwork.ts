import { isEssentialTrafficOnly } from './privacyLevel.js'
import { getInitialSettings } from './settings/settings.js'

/**
 * Opt-in gate for proactive background networking: update checks, plugin
 * marketplaces/autoupdate, background discovery, startup key verification.
 *
 * The only traffic enabled by default is what the current request needs
 * (model API calls and tools the model invokes). Everything else stays off
 * unless `backgroundNetwork: true` is set in settings.json.
 *
 * CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC still forces this off.
 */
export function isBackgroundNetworkEnabled(): boolean {
  if (isEssentialTrafficOnly()) {
    return false
  }
  return getInitialSettings().backgroundNetwork === true
}
