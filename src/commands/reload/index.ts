/**
 * /reload — Refresh skills and plugins in the running session. Merges the
 * former /reload-skills and /reload-plugins commands (kept as aliases).
 * Implementation is lazy-loaded.
 */
import type { Command } from '../../commands.js'

const reload = {
  type: 'local',
  name: 'reload',
  aliases: ['reload-plugins', 'reload-skills'],
  description: 'Reload skills and plugins in the current session',
  // SDK callers use query.reloadPlugins() (control request) instead of
  // sending this as a text prompt — that returns structured data
  // (commands, agents, plugins, mcpServers) for UI updates.
  supportsNonInteractive: false,
  load: () => import('./reload.js'),
} satisfies Command

export default reload
