import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import fs from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  getIsInteractive,
  getIsNonInteractiveSession,
  setIsInteractive,
  setOriginalCwd,
} from '../../bootstrap/state.js'
import {
  getGlobalConfig,
  saveGlobalConfig,
} from '../../utils/config.js'
import {
  getSettingsForSource,
  setSessionUserMainProfile,
  updateSettingsForSource,
} from '../../utils/settings/settings.js'
import { resetSettingsCache } from '../../utils/settings/settingsCache.js'
import configCommand from './index.js'
import { localCall } from './config.js'
import {
  applyConfigShorthandArgs,
  getConfigShorthandHelp,
  getConfigShorthandKeyNames,
} from './configSettings.js'

let root: string
let originalCwd: string
let originalConfigDir: string | undefined
let originalNodeEnv: string | undefined
let savedGlobalConfig: Record<string, unknown>
let savedStateIsInteractive: boolean

beforeEach(() => {
  originalCwd = process.cwd()
  root = fs.mkdtempSync(join(tmpdir(), 'claudium-config-shorthand-'))
  originalConfigDir = process.env.CLAUDE_CONFIG_DIR
  originalNodeEnv = process.env.NODE_ENV
  savedStateIsInteractive = getIsInteractive()
  process.env.CLAUDE_CONFIG_DIR = root
  process.env.NODE_ENV = 'test'
  setOriginalCwd(root)
  savedGlobalConfig = { ...getGlobalConfig() }
  setSessionUserMainProfile(undefined)
  resetSettingsCache()
})

afterEach(() => {
  setSessionUserMainProfile(undefined)
  resetSettingsCache()
  saveGlobalConfig(current => ({ ...current, ...savedGlobalConfig }))
  setOriginalCwd(originalCwd)
  if (originalConfigDir === undefined) {
    delete process.env.CLAUDE_CONFIG_DIR
  } else {
    process.env.CLAUDE_CONFIG_DIR = originalConfigDir
  }
  if (originalNodeEnv === undefined) {
    delete process.env.NODE_ENV
  } else {
    process.env.NODE_ENV = originalNodeEnv
  }
  setIsInteractive(savedStateIsInteractive)
  fs.rmSync(root, { recursive: true, force: true })
})

function readSettingsFile(source: 'userSettings' | 'localSettings'): Record<string, unknown> {
  const path =
    source === 'userSettings'
      ? join(root, 'settings.json')
      : join(root, '.claude', 'settings.local.json')
  return JSON.parse(fs.readFileSync(path, 'utf8')) as Record<string, unknown>
}

describe('parse and apply /config key=value', () => {
  test('parses booleans, strings, numbers, quoted values, and multiple pairs', () => {
    const result = applyConfigShorthandArgs(
      'thinking=false cleanupPeriodDays=7 language=spanish outputStyle="concise style"',
    )
    expect(result.hasError).toBe(false)
    expect(result.changedKeys).toEqual([
      'thinking',
      'cleanupPeriodDays',
      'language',
      'outputStyle',
    ])

    expect(readSettingsFile('userSettings')).toMatchObject({
      alwaysThinkingEnabled: false,
      cleanupPeriodDays: 7,
      language: 'spanish',
    })
    expect(readSettingsFile('localSettings')).toMatchObject({
      outputStyle: 'concise style',
    })
    expect(getSettingsForSource('userSettings')?.cleanupPeriodDays).toBe(7)
    expect(getSettingsForSource('localSettings')?.outputStyle).toBe('concise style')
  })

  test('updates only the specified key and preserves unrelated settings and nested siblings', () => {
    updateSettingsForSource('userSettings', {
      cleanupPeriodDays: 45,
      permissions: {
        allow: ['Bash(git status)'],
        deny: ['Bash(git push)'],
        defaultMode: 'default',
      },
      theme: 'dark',
    })
    resetSettingsCache()

    const result = applyConfigShorthandArgs('defaultPermissionMode=plan cleanupPeriodDays=9')
    expect(result.hasError).toBe(false)

    const user = readSettingsFile('userSettings')
    expect(user.cleanupPeriodDays).toBe(9)
    expect(user.permissions).toEqual({
      allow: ['Bash(git status)'],
      deny: ['Bash(git push)'],
      defaultMode: 'plan',
    })
    expect(getSettingsForSource('userSettings')?.permissions?.allow).toEqual([
      'Bash(git status)',
    ])
  })

  test('writes verbose/theme to global config and syncs AppState', () => {
    const updates: Array<Record<string, unknown>> = []
    const result = applyConfigShorthandArgs('verbose=true theme=light', {
      setAppState(updater) {
        const state = {
          verbose: false,
          settings: {},
        } as never
        updates.push(updater(state) as unknown as Record<string, unknown>)
      },
    })
    expect(result.hasError).toBe(false)
    expect(getGlobalConfig().verbose).toBe(true)
    expect(getGlobalConfig().theme).toBe('light')
    expect(updates[0]?.verbose).toBe(true)
  })

  test('sets and clears the main model while preserving other model profiles', () => {
    const result = applyConfigShorthandArgs('model=claude-sonnet-4-5')
    expect(result.hasError).toBe(false)
    expect(getSettingsForSource('userSettings')?.modelProfiles?.main?.model).toBe(
      'claude-sonnet-4-5',
    )

    const clearResult = applyConfigShorthandArgs('model=default')
    expect(clearResult.hasError).toBe(false)
    expect(
      getSettingsForSource('userSettings')?.modelProfiles?.main?.model,
    ).toBeUndefined()

    const error = applyConfigShorthandArgs('model=sonnet')
    expect(error.hasError).toBe(true)
    expect(error.output).toContain('explicit model ID')
  })

  test('rejects invalid values without writing any setting', () => {
    updateSettingsForSource('userSettings', { cleanupPeriodDays: 12 })
    resetSettingsCache()
    const before = fs.readFileSync(join(root, 'settings.json'), 'utf8')

    const invalidBoolean = applyConfigShorthandArgs('verbose=maybe')
    expect(invalidBoolean.hasError).toBe(true)
    expect(getGlobalConfig().verbose).not.toBe('maybe')

    const invalidEnum = applyConfigShorthandArgs('theme=neon')
    expect(invalidEnum.hasError).toBe(true)
    expect(invalidEnum.output).toContain('takes one of')

    const invalidNumber = applyConfigShorthandArgs('cleanupPeriodDays=1.5')
    expect(invalidNumber.hasError).toBe(true)
    expect(fs.readFileSync(join(root, 'settings.json'), 'utf8')).toBe(before)
  })

  test('rejects unknown keys and malformed arguments without writing anything', () => {
    updateSettingsForSource('userSettings', { cleanupPeriodDays: 12 })
    resetSettingsCache()
    const before = fs.readFileSync(join(root, 'settings.json'), 'utf8')

    const unknown = applyConfigShorthandArgs('notARealKey=true')
    expect(unknown.hasError).toBe(true)
    expect(unknown.output).toContain("isn't a /config setting")

    const malformed = applyConfigShorthandArgs('verbose')
    expect(malformed.hasError).toBe(true)
    expect(malformed.output).toContain('Expected key=value')

    const mixed = applyConfigShorthandArgs('cleanupPeriodDays=3 unknownKey=1')
    expect(mixed.hasError).toBe(true)
    expect(fs.readFileSync(join(root, 'settings.json'), 'utf8')).toBe(before)
    expect(getSettingsForSource('userSettings')?.cleanupPeriodDays).toBe(12)
  })

  test('supports model and thinking shorthands with aliases', () => {
    expect(applyConfigShorthandArgs('alwaysThinkingEnabled=true').hasError).toBe(false)
    expect(readSettingsFile('userSettings').alwaysThinkingEnabled).toBe(true)
    expect(applyConfigShorthandArgs('modelProfiles.main.model=claude-opus-4-5').hasError).toBe(
      false,
    )
    expect(getSettingsForSource('userSettings')?.modelProfiles?.main?.model).toBe(
      'claude-opus-4-5',
    )
  })
})

describe('/config --help', () => {
  test('lists its shorthand keys with types and descriptions', () => {
    const help = getConfigShorthandHelp()
    expect(help).toContain('Usage: /config [key=value ...]')
    for (const key of ['thinking', 'model', 'theme', 'verbose']) {
      expect(help).toContain(key)
    }
    expect(help).toContain('thinking, thinkingEnabled, alwaysThinkingEnabled <true|false>')
    expect(help).toContain('theme <auto|dark|light|')
    expect(help).toContain('model, modelProfileMain, modelProfiles.main.model <model-id|default>')
    expect(help).toContain('theme=light')
    expect(getConfigShorthandKeyNames()).toEqual(
      expect.arrayContaining(['thinking', 'model', 'theme', 'verbose']),
    )
  })

  test('returns help from the command in both help spellings', async () => {
    const context = { setAppState: () => {} } as never
    for (const arg of ['--help', '-h', 'help']) {
      const result = await localCall(arg, context)
      expect(result.type).toBe('text')
      if (result.type === 'text') {
        expect(result.value).toContain('Usage: /config [key=value ...]')
        expect(result.value).toContain('thinking')
      }
    }
  })
})

describe('/config command dispatch', () => {
  test('uses a local command in non-interactive mode with non-interactive support', () => {
    setIsInteractive(false)
    expect(getIsNonInteractiveSession()).toBe(true)
    expect(configCommand.type).toBe('local')
    expect((configCommand as { supportsNonInteractive?: boolean }).supportsNonInteractive).toBe(
      true,
    )
    expect(configCommand.name).toBe('config')
    expect(configCommand.aliases).toEqual(['settings'])
  })

  test('uses local-jsx in interactive mode and applies key=value via local call', async () => {
    setIsInteractive(true)
    expect(getIsNonInteractiveSession()).toBe(false)
    expect(configCommand.type).toBe('local-jsx')

    const result = await localCall('verbose=true', {
      setAppState: () => {},
    } as never)
    expect(result.type).toBe('text')
    if (result.type === 'text') {
      expect(result.value).toContain('Set verbose to true')
    }
    expect(getGlobalConfig().verbose).toBe(true)
  })

  test('prints usage and help for empty arguments in non-interactive mode', async () => {
    const result = await localCall('', { setAppState: () => {} } as never)
    expect(result.type).toBe('text')
    if (result.type === 'text') {
      expect(result.value).toContain('Available keys:')
    }
  })
})
