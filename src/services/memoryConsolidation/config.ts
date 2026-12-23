// Leaf config module — intentionally minimal imports so UI components
// can read the memory consolidation enabled state without dragging in the
// forked agent / task registry / message builder chain that consolidation.ts
// pulls in.

import { getInitialSettings } from '../../utils/settings/settings.js'

/**
 * Whether background memory consolidation should run. Controlled by the
 * autoMemoryConsolidationEnabled setting in settings.json; off unless the
 * user opts in.
 */
export function isMemoryConsolidationEnabled(): boolean {
  return getInitialSettings().autoMemoryConsolidationEnabled === true
}
