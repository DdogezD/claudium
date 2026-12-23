import { isInBundledMode } from 'src/utils/bundledMode.js';
import { getCurrentInstallationType } from 'src/utils/doctorDiagnostic.js';
import { isEnvTruthy } from 'src/utils/envUtils.js';
import { useStartupNotification } from './useStartupNotification.js';
const NPM_DEPRECATION_MESSAGE = 'The npm installation is deprecated.';
export function useNpmDeprecationNotification() {
  // Disabled in claude-code-clean - no update notifications
  useStartupNotification(async () => null);
}
