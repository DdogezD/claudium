import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  getAllowedSettingSources,
  getOriginalCwd,
  setAllowedSettingSources,
  setFlagSettingsInline,
  setOriginalCwd,
} from '../../bootstrap/state.js'
import { clearMdmSettingsCache } from '../settings/mdm/settings.js'
import {
  resetSettingsCache,
  setCachedSettingsForSource,
  setSessionSettingsCache,
} from '../settings/settingsCache.js'
import { SettingsSchema } from '../settings/types.js'
import {
  addToExcludedCommands,
  SandboxManager,
} from './sandbox-adapter.js'

const originalCwd = getOriginalCwd()
const originalConfigDir = process.env.CLAUDE_CONFIG_DIR
const originalSources = getAllowedSettingSources()
let root: string
let project: string
let configDir: string

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'claudium-sandbox-excluded-'))
  project = join(root, 'project')
  configDir = join(root, 'config')
  mkdirSync(project, { recursive: true })
  mkdirSync(configDir, { recursive: true })
  process.env.CLAUDE_CONFIG_DIR = configDir
  setOriginalCwd(project)
  setAllowedSettingSources(originalSources)
  setFlagSettingsInline(null)
  clearMdmSettingsCache()
  resetSettingsCache()
})

afterEach(() => {
  resetSettingsCache()
  clearMdmSettingsCache()
  setFlagSettingsInline(null)
  setAllowedSettingSources(originalSources)
  setOriginalCwd(originalCwd)
  if (originalConfigDir === undefined) {
    delete process.env.CLAUDE_CONFIG_DIR
  } else {
    process.env.CLAUDE_CONFIG_DIR = originalConfigDir
  }
  rmSync(root, { recursive: true, force: true })
})

function installSettings({
  policy = {},
  local = null,
  merged = {},
}: {
  policy?: Record<string, unknown>
  local?: Record<string, unknown> | null
  merged?: Record<string, unknown>
}): void {
  resetSettingsCache()
  setCachedSettingsForSource('userSettings', null)
  setCachedSettingsForSource('projectSettings', null)
  setCachedSettingsForSource('localSettings', local as never)
  setCachedSettingsForSource('flagSettings', null)
  setCachedSettingsForSource('policySettings', policy as never)
  setSessionSettingsCache({ settings: merged as never, errors: [] })
}

describe('sandbox allowManagedExcludedCommandsOnly schema', () => {
  test('accepts the boolean and rejects non-booleans', () => {
    expect(
      SettingsSchema().safeParse({
        sandbox: { allowManagedExcludedCommandsOnly: true },
      }).success,
    ).toBe(true)
    expect(
      SettingsSchema().safeParse({
        sandbox: { allowManagedExcludedCommandsOnly: 'yes' },
      }).success,
    ).toBe(false)
  })
})

describe('sandbox allowManagedExcludedCommandsOnly', () => {
  test('returns only policy excludedCommands when enabled in managed settings', () => {
    installSettings({
      policy: {
        sandbox: {
          allowManagedExcludedCommandsOnly: true,
          excludedCommands: ['git status'],
        },
      },
      local: { sandbox: { excludedCommands: ['npm test'] } },
      merged: {
        sandbox: {
          excludedCommands: ['git status', 'npm test', 'cargo build'],
        },
      },
    })

    expect(SandboxManager.getExcludedCommands()).toEqual(['git status'])
  })

  test('returns merged excludedCommands when the policy flag is absent', () => {
    installSettings({
      policy: { sandbox: { excludedCommands: ['policy-only'] } },
      local: { sandbox: { excludedCommands: ['npm test'] } },
      merged: {
        sandbox: {
          excludedCommands: ['npm test', 'cargo build'],
        },
      },
    })

    expect(SandboxManager.getExcludedCommands()).toEqual([
      'npm test',
      'cargo build',
    ])
  })

  test('a flag in non-policy settings does not restrict excluded commands', () => {
    installSettings({
      policy: {},
      local: {
        sandbox: {
          allowManagedExcludedCommandsOnly: true,
          excludedCommands: ['npm test'],
        },
      },
      merged: {
        sandbox: {
          allowManagedExcludedCommandsOnly: true,
          excludedCommands: ['npm test', 'cargo build'],
        },
      },
    })

    expect(SandboxManager.getExcludedCommands()).toEqual([
      'npm test',
      'cargo build',
    ])
  })

  test('addToExcludedCommands refuses to modify local settings when the policy flag is enabled', () => {
    const localFile = join(project, '.claude', 'settings.local.json')
    mkdirSync(join(project, '.claude'), { recursive: true })
    writeFileSync(
      localFile,
      JSON.stringify({ sandbox: { excludedCommands: ['existing'] } }),
    )
    setCachedSettingsForSource('policySettings', {
      sandbox: { allowManagedExcludedCommandsOnly: true },
    } as never)
    setCachedSettingsForSource('localSettings', {
      sandbox: { excludedCommands: ['existing'] },
    } as never)

    expect(() => addToExcludedCommands('new-command')).toThrow(
      /allowManagedExcludedCommandsOnly/,
    )
    expect(
      JSON.parse(readFileSync(localFile, 'utf8')).sandbox.excludedCommands,
    ).toEqual(['existing'])
  })

  test('addToExcludedCommands still writes local settings when the policy flag is off', () => {
    installSettings({ policy: {} })
    const localFile = join(project, '.claude', 'settings.local.json')
    expect(existsSync(localFile)).toBe(false)

    expect(addToExcludedCommands('echo hi')).toBe('echo hi')
    expect(existsSync(localFile)).toBe(true)
    expect(
      JSON.parse(readFileSync(localFile, 'utf8')).sandbox.excludedCommands,
    ).toEqual(['echo hi'])
  })
})
