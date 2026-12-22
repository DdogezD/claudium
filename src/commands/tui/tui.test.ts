import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import fs from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setOriginalCwd } from '../../bootstrap/state.js'
import {
  _resetForTesting,
  _resetTmuxControlModeProbeForTesting,
  isFullscreenEnvEnabled,
} from '../../utils/fullscreen.js'
import {
  getInitialSettings,
  getSettingsForSource,
} from '../../utils/settings/settings.js'
import { resetSettingsCache } from '../../utils/settings/settingsCache.js'
import { SettingsSchema } from '../../utils/settings/types.js'
import { call, parseTuiRendererArg } from './tui.js'
import tuiCommand from './index.js'

let root: string
let originalCwd: string
let originalConfigDir: string | undefined
let originalNoFlicker: string | undefined
let originalTmux: string | undefined
let originalTermProgram: string | undefined
let originalTerm: string | undefined

function writeUserSettings(settings: Record<string, unknown>): void {
  fs.writeFileSync(join(root, 'settings.json'), JSON.stringify(settings))
  resetSettingsCache()
}

function runCommand(arg: string): {
  done: Array<{ result?: string; options?: unknown }>
  contextUpdates: Array<Record<string, unknown>>
} {
  const done: Array<{ result?: string; options?: unknown }> = []
  const contextUpdates: Array<Record<string, unknown>> = []
  const context = {
    setAppState(updater: (prev: Record<string, unknown>) => Record<string, unknown>) {
      contextUpdates.push(updater({ settings: {}, other: 1 }))
    },
  } as never
  void call(
    (result, options) => {
      done.push({ result, options })
    },
    context,
    arg,
  )
  return { done, contextUpdates }
}

async function callAndFlush(arg: string): Promise<{
  result?: string
  options?: { display?: string }
}> {
  let captured: { result?: string; options?: { display?: string } } = {}
  const context = {
    setAppState() {},
  } as never
  await call(
    (result, options) => {
      captured = { result, options }
    },
    context,
    arg,
  )
  return captured
}

beforeEach(() => {
  root = fs.mkdtempSync(join(tmpdir(), 'claudium-tui-'))
  originalCwd = process.cwd()
  originalConfigDir = process.env.CLAUDE_CONFIG_DIR
  originalNoFlicker = process.env.CLAUDE_CODE_NO_FLICKER
  originalTmux = process.env.TMUX
  originalTermProgram = process.env.TERM_PROGRAM
  originalTerm = process.env.TERM
  process.env.CLAUDE_CONFIG_DIR = root
  delete process.env.CLAUDE_CODE_NO_FLICKER
  delete process.env.TMUX
  delete process.env.TERM_PROGRAM
  delete process.env.TERM
  setOriginalCwd(root)
  resetSettingsCache()
  _resetForTesting()
  _resetTmuxControlModeProbeForTesting()
})

afterEach(() => {
  resetSettingsCache()
  _resetForTesting()
  _resetTmuxControlModeProbeForTesting()
  setOriginalCwd(originalCwd)
  if (originalConfigDir === undefined) {
    delete process.env.CLAUDE_CONFIG_DIR
  } else {
    process.env.CLAUDE_CONFIG_DIR = originalConfigDir
  }
  if (originalNoFlicker === undefined) {
    delete process.env.CLAUDE_CODE_NO_FLICKER
  } else {
    process.env.CLAUDE_CODE_NO_FLICKER = originalNoFlicker
  }
  if (originalTmux === undefined) {
    delete process.env.TMUX
  } else {
    process.env.TMUX = originalTmux
  }
  if (originalTermProgram === undefined) {
    delete process.env.TERM_PROGRAM
  } else {
    process.env.TERM_PROGRAM = originalTermProgram
  }
  if (originalTerm === undefined) {
    delete process.env.TERM
  } else {
    process.env.TERM = originalTerm
  }
  fs.rmSync(root, { recursive: true, force: true })
})

describe('parseTuiRendererArg', () => {
  test('parses fullscreen, default, and classic alias', () => {
    expect(parseTuiRendererArg('fullscreen')).toBe('fullscreen')
    expect(parseTuiRendererArg(' FULLSCREEN ')).toBe('fullscreen')
    expect(parseTuiRendererArg('default')).toBe('default')
    expect(parseTuiRendererArg('classic')).toBe('default')
    expect(parseTuiRendererArg('CLAssic')).toBe('default')
  })

  test('rejects unknown values', () => {
    expect(parseTuiRendererArg('')).toBeNull()
    expect(parseTuiRendererArg('flicker')).toBeNull()
    expect(parseTuiRendererArg('fullscreen default')).toBeNull()
  })
})

describe('tui settings schema', () => {
  test('accepts default and fullscreen, rejects other values', () => {
    expect(SettingsSchema().safeParse({ tui: 'default' }).success).toBe(true)
    expect(SettingsSchema().safeParse({ tui: 'fullscreen' }).success).toBe(
      true,
    )
    expect(SettingsSchema().safeParse({ tui: 'classic' }).success).toBe(false)
    expect(SettingsSchema().safeParse({ tui: true }).success).toBe(false)
  })
})

describe('/tui command', () => {
  test('is registered as a local-jsx command with the expected metadata', () => {
    expect(tuiCommand.type).toBe('local-jsx')
    expect(tuiCommand.name).toBe('tui')
    expect(tuiCommand.description).toBe(
      'Set the terminal UI renderer (default | fullscreen)',
    )
    expect(tuiCommand.argumentHint).toBe('[default|fullscreen]')
  })

  test('writes tui: fullscreen to user settings', async () => {
    writeUserSettings({ theme: 'dark' })
    const { result } = await callAndFlush('fullscreen')
    expect(result).toContain('set to fullscreen')
    expect(result).toContain('Restart Claudium to apply')
    expect(getSettingsForSource('userSettings')?.tui).toBe('fullscreen')
    expect(getInitialSettings().tui).toBe('fullscreen')
    // Existing settings are preserved.
    const raw = JSON.parse(
      fs.readFileSync(join(root, 'settings.json'), 'utf8'),
    ) as Record<string, unknown>
    expect(raw.theme).toBe('dark')
    expect(raw.tui).toBe('fullscreen')
  })

  test('treats classic as an alias for default', async () => {
    writeUserSettings({ tui: 'fullscreen' })
    const { result } = await callAndFlush('classic')
    expect(result).toContain('set to default')
    expect(getSettingsForSource('userSettings')?.tui).toBe('default')
  })

  test('accepts default and writes tui: default', async () => {
    writeUserSettings({ tui: 'fullscreen' })
    const { result } = await callAndFlush('default')
    expect(result).toContain('set to default')
    expect(getSettingsForSource('userSettings')?.tui).toBe('default')
  })

  test('reports when the setting is already at the requested value', async () => {
    writeUserSettings({ tui: 'fullscreen' })
    const { result } = await callAndFlush('fullscreen')
    expect(result).toContain('already set to fullscreen')
  })

  test('with no arguments shows current renderer and usage', async () => {
    writeUserSettings({ tui: 'fullscreen' })
    const { result } = await callAndFlush('')
    expect(result).toContain('Terminal UI renderer: fullscreen')
    expect(result).toContain('Usage: /tui')
    expect(result).toContain('classic')
  })

  test('reports default renderer when unset', async () => {
    const { result } = await callAndFlush('')
    expect(result).toContain('Terminal UI renderer: default')
  })

  test('rejects invalid arguments without writing settings', async () => {
    writeUserSettings({ theme: 'dark' })
    const before = fs.readFileSync(join(root, 'settings.json'), 'utf8')
    const { result } = await callAndFlush('bogus')
    expect(result).toContain('Invalid arguments')
    expect(result).toContain('Usage: /tui')
    expect(fs.readFileSync(join(root, 'settings.json'), 'utf8')).toBe(before)
    expect(getInitialSettings().tui).toBeUndefined()
  })

  test('rejects extra tokens without writing settings', async () => {
    const { result } = await callAndFlush('fullscreen extra')
    expect(result).toContain('Invalid arguments')
    expect(getInitialSettings().tui).toBeUndefined()
  })

  test('syncs AppState settings after writing', async () => {
    const { done, contextUpdates } = runCommand('fullscreen')
    await Promise.resolve()
    expect(done.length).toBe(1)
    expect(contextUpdates.length).toBe(1)
    expect(
      (contextUpdates[0]?.settings as { tui?: string } | undefined)?.tui,
    ).toBe('fullscreen')
  })

  test('notes an env override when CLAUDE_CODE_NO_FLICKER is set', async () => {
    process.env.CLAUDE_CODE_NO_FLICKER = '0'
    const { result } = await callAndFlush('fullscreen')
    expect(result).toContain('set to fullscreen')
    expect(result).toContain('CLAUDE_CODE_NO_FLICKER is set')
  })
})

describe('isFullscreenEnvEnabled with tui setting', () => {
  test('is false when neither env nor setting enables it', () => {
    expect(isFullscreenEnvEnabled()).toBe(false)
  })

  test('is true when settings.tui is fullscreen', () => {
    writeUserSettings({ tui: 'fullscreen' })
    expect(isFullscreenEnvEnabled()).toBe(true)
  })

  test('is false when settings.tui is default', () => {
    writeUserSettings({ tui: 'default' })
    expect(isFullscreenEnvEnabled()).toBe(false)
  })

  test('env CLAUDE_CODE_NO_FLICKER=0 overrides settings.tui=fullscreen', () => {
    writeUserSettings({ tui: 'fullscreen' })
    process.env.CLAUDE_CODE_NO_FLICKER = '0'
    expect(isFullscreenEnvEnabled()).toBe(false)
  })

  test('env CLAUDE_CODE_NO_FLICKER=1 overrides settings.tui=default', () => {
    writeUserSettings({ tui: 'default' })
    process.env.CLAUDE_CODE_NO_FLICKER = '1'
    expect(isFullscreenEnvEnabled()).toBe(true)
  })

  test('env CLAUDE_CODE_NO_FLICKER=1 overrides tmux -CC auto-disable', () => {
    process.env.TMUX = 'tmux-1,1,0'
    process.env.TERM_PROGRAM = 'iTerm.app'
    process.env.TERM = 'xterm-256color'
    _resetTmuxControlModeProbeForTesting()
    expect(isFullscreenEnvEnabled()).toBe(false)

    process.env.CLAUDE_CODE_NO_FLICKER = '1'
    expect(isFullscreenEnvEnabled()).toBe(true)
  })

  test('tmux -CC disables fullscreen even when settings.tui is fullscreen', () => {
    writeUserSettings({ tui: 'fullscreen' })
    process.env.TMUX = 'tmux-1,1,0'
    process.env.TERM_PROGRAM = 'iTerm.app'
    process.env.TERM = 'xterm-256color'
    _resetTmuxControlModeProbeForTesting()
    expect(isFullscreenEnvEnabled()).toBe(false)
  })
})
