/**
 * AutoUpdaterWrapper stub for claudium
 * All auto-update functionality disabled
 */

import * as React from 'react';
import type { AutoUpdaterResult } from '../utils/autoUpdater.js';

type Props = {
  verbose: boolean;
  onAutoUpdaterResult: (result: AutoUpdaterResult) => void;
  autoUpdaterResult: AutoUpdaterResult | null;
  isUpdating: boolean;
  onChangeIsUpdating: (isUpdating: boolean) => void;
  showSuccessMessage: boolean;
};

export function AutoUpdaterWrapper(_props: Props): React.ReactNode {
  return null;
}