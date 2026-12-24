import type { LocalJSXCommandCall } from '../../types/command.js'
import { isFullscreenEnvEnabled } from '../../utils/fullscreen.js'
import {
  getInitialSettings,
  updateSettingsForSource,
} from '../../utils/settings/settings.js'

type TuiRendererSetting = 'inline' | 'fullscreen'

const USAGE =
  'Usage: /tui <inline|fullscreen>. Run /tui fullscreen to switch to flicker-free rendering in the same conversation.'

/**
 * Parses a single /tui argument.
 */
export function parseTuiRendererArg(
  arg: string,
): TuiRendererSetting | null {
  switch (arg.trim().toLowerCase()) {
    case 'fullscreen':
      return 'fullscreen'
    case 'inline':
      return 'inline'
    default:
      return null
  }
}

export const call: LocalJSXCommandCall = async (onDone, context, args) => {
  const rawArg = (args ?? '').trim()

  if (!rawArg) {
    const current = isFullscreenEnvEnabled() ? 'fullscreen' : 'inline'
    onDone(
      `Terminal UI renderer: ${current}\n` +
        `${USAGE}\n` +
        '  inline      Inline renderer\n' +
        '  fullscreen  Flicker-free fullscreen renderer',
      { display: 'system' },
    )
    return null
  }

  const tokens = rawArg.split(/\s+/)
  const target =
    tokens.length === 1 ? parseTuiRendererArg(tokens[0] ?? '') : null
  if (!target) {
    onDone(`Invalid arguments: "${rawArg}". ${USAGE}`, { display: 'system' })
    return null
  }

  const currentSetting = getInitialSettings().tui
  if (currentSetting === target) {
    onDone(`Terminal UI renderer is already set to ${target}.`, {
      display: 'system',
    })
    return null
  }

  const result = updateSettingsForSource('userSettings', { tui: target })
  if (result.error) {
    onDone(`Failed to save tui setting: ${result.error.message}`, {
      display: 'system',
    })
    return null
  }

  // Refresh AppState so the in-memory settings snapshot matches disk.
  context.setAppState?.(prev => ({
    ...prev,
    settings: getInitialSettings(),
  }))

  const envOverride =
    process.env.CLAUDE_CODE_NO_FLICKER !== undefined &&
    process.env.CLAUDE_CODE_NO_FLICKER !== ''
  onDone(
    `Terminal UI renderer set to ${target}.` +
      (envOverride
        ? ' Note: CLAUDE_CODE_NO_FLICKER is set and overrides the tui setting.'
        : ''),
    { display: 'system' },
  )
  return null
}
