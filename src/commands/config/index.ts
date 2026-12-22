import { getIsNonInteractiveSession } from '../../bootstrap/state.js'
import type { Command } from '../../commands.js'

const config = {
  aliases: ['settings'],
  name: 'config',
  // Headless (-p / SDK) cannot mount the settings panel, so the command
  // exposes itself as a plain local command there and supports key=value
  // syntax in both modes.
  get type() {
    return getIsNonInteractiveSession() ? 'local' : 'local-jsx'
  },
  supportsNonInteractive: true,
  description: 'Open config panel or set settings with key=value',
  argumentHint: '[key=value ...]',
  load: () => import('./config.js'),
} as unknown as Command

export default config
