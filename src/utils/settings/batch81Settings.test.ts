import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import fs from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  getAllowedSettingSources,
  setAllowedSettingSources,
  setFlagSettingsInline,
  setOriginalCwd,
} from '../../bootstrap/state.js'
import {
  captureHooksConfigSnapshot,
  getHooksConfigFromSnapshot,
  resetHooksConfigSnapshot,
  shouldAllowManagedHooksOnly,
  shouldDisableAllHooksIncludingManaged,
} from '../hooks/hooksConfigSnapshot.js'
import {
  clearMdmSettingsCache,
  setMdmSettingsCache,
} from './mdm/settings.js'
import { resetSettingsCache } from './settingsCache.js'
import {
  getInitialSettings,
  getSettingsForSource,
} from './settings.js'
import { SettingsSchema } from './types.js'

const originalCwd = process.cwd()
const originalConfigDir = process.env.CLAUDE_CONFIG_DIR
const originalSafeEnv = process.env.CLAUDE_CODE_SAFE_MODE
const originalSimpleEnv = process.env.CLAUDE_CODE_SIMPLE
const originalArgv = [...process.argv]
const originalSources = getAllowedSettingSources()
let root: string
let project: string
let configDir: string

function writeJson(path: string, value: unknown): void {
  fs.mkdirSync(join(path, '..'), { recursive: true })
  fs.writeFileSync(path, JSON.stringify(value))
}

function writeUser(value: unknown): void {
  writeJson(join(configDir, 'settings.json'), value)
}

function writeProject(value: unknown): void {
  writeJson(join(project, '.claude', 'settings.json'), value)
}

function writeLocal(value: unknown): void {
  writeJson(join(project, '.claude', 'settings.local.json'), value)
}

beforeEach(() => {
  root = fs.mkdtempSync(join(tmpdir(), 'claudium-batch81-settings-'))
  project = join(root, 'project')
  configDir = join(root, 'config')
  fs.mkdirSync(project, { recursive: true })
  fs.mkdirSync(configDir, { recursive: true })
  process.env.CLAUDE_CONFIG_DIR = configDir
  delete process.env.CLAUDE_CODE_SAFE_MODE
  delete process.env.CLAUDE_CODE_SIMPLE
  process.argv = [originalArgv[0]!, originalArgv[1]!]
  setOriginalCwd(project)
  setFlagSettingsInline(null)
  setAllowedSettingSources(originalSources)
  clearMdmSettingsCache()
  resetHooksConfigSnapshot()
  resetSettingsCache()
})

afterEach(() => {
  clearMdmSettingsCache()
  setFlagSettingsInline(null)
  setOriginalCwd(originalCwd)
  setAllowedSettingSources(originalSources)
  resetHooksConfigSnapshot()
  resetSettingsCache()
  process.argv = [...originalArgv]
  if (originalConfigDir === undefined) {
    delete process.env.CLAUDE_CONFIG_DIR
  } else {
    process.env.CLAUDE_CONFIG_DIR = originalConfigDir
  }
  if (originalSafeEnv === undefined) {
    delete process.env.CLAUDE_CODE_SAFE_MODE
  } else {
    process.env.CLAUDE_CODE_SAFE_MODE = originalSafeEnv
  }
  if (originalSimpleEnv === undefined) {
    delete process.env.CLAUDE_CODE_SIMPLE
  } else {
    process.env.CLAUDE_CODE_SIMPLE = originalSimpleEnv
  }
  fs.rmSync(root, { recursive: true, force: true })
})

describe('batch 81 settings schema', () => {
  test('accepts optional boolean disableSkillShellExecution and disableBundledSkills', () => {
    expect(
      SettingsSchema().safeParse({
        disableSkillShellExecution: true,
        disableBundledSkills: false,
      }).success,
    ).toBe(true)
    expect(
      SettingsSchema().safeParse({ disableSkillShellExecution: 'yes' }).success,
    ).toBe(false)
    expect(
      SettingsSchema().safeParse({ disableBundledSkills: 1 }).success,
    ).toBe(false)
  })
})

describe('user-over-project precedence', () => {
  test('user settings win over project settings for protected keys', () => {
    writeUser({
      disableAllHooks: true,
      disableSkillShellExecution: false,
      skipWebFetchPreflight: true,
    })
    writeProject({
      disableAllHooks: false,
      disableSkillShellExecution: true,
      skipWebFetchPreflight: false,
    })
    resetSettingsCache()

    const settings = getInitialSettings()
    expect(settings.disableAllHooks).toBe(true)
    expect(settings.disableSkillShellExecution).toBe(false)
    expect(settings.skipWebFetchPreflight).toBe(true)
  })

  test('local, flag, and policy settings still override user settings', () => {
    writeUser({
      disableAllHooks: true,
      disableSkillShellExecution: true,
      skipWebFetchPreflight: true,
    })
    writeProject({
      disableAllHooks: true,
      disableSkillShellExecution: true,
      skipWebFetchPreflight: true,
    })
    resetSettingsCache()
    expect(getInitialSettings().disableSkillShellExecution).toBe(true)

    writeLocal({ disableSkillShellExecution: false })
    resetSettingsCache()
    expect(getInitialSettings().disableSkillShellExecution).toBe(false)

    setFlagSettingsInline({
      disableSkillShellExecution: true,
      skipWebFetchPreflight: false,
    })
    resetSettingsCache()
    expect(getInitialSettings().disableSkillShellExecution).toBe(true)
    expect(getInitialSettings().skipWebFetchPreflight).toBe(false)

    setMdmSettingsCache(
      {
        settings: {
          disableSkillShellExecution: false,
          skipWebFetchPreflight: true,
        },
        errors: [],
      },
      { settings: {}, errors: [] },
    )
    resetSettingsCache()
    expect(getInitialSettings().disableSkillShellExecution).toBe(false)
    expect(getInitialSettings().skipWebFetchPreflight).toBe(true)
  })

  test('a project value applies when the user did not set the key', () => {
    writeUser({ cleanupPeriodDays: 7 })
    writeProject({ disableSkillShellExecution: true })
    resetSettingsCache()

    expect(getInitialSettings().disableSkillShellExecution).toBe(true)
  })
})

describe('safe mode hook settings overlay', () => {
  const hook = {
    PreToolUse: [
      {
        matcher: 'Write',
        hooks: [{ type: 'command', command: 'echo hi' }],
      },
    ],
  }

  test('disables all hooks including managed hooks and hides hook snapshot entries', () => {
    writeUser({ hooks: hook })
    resetSettingsCache()
    expect(getInitialSettings().disableAllHooks).toBeUndefined()

    process.argv.push('--safe-mode')
    resetSettingsCache()
    expect(getInitialSettings().disableAllHooks).toBe(true)
    expect(getSettingsForSource('policySettings')?.disableAllHooks).toBe(true)
    expect(shouldDisableAllHooksIncludingManaged()).toBe(true)
    expect(shouldAllowManagedHooksOnly()).toBe(false)

    captureHooksConfigSnapshot()
    expect(getHooksConfigFromSnapshot()).toEqual({})
  })

  test('env safe mode has the same hook behavior', () => {
    writeUser({ hooks: hook })
    process.env.CLAUDE_CODE_SAFE_MODE = '1'
    resetSettingsCache()

    expect(getInitialSettings().disableAllHooks).toBe(true)
    expect(shouldDisableAllHooksIncludingManaged()).toBe(true)
    captureHooksConfigSnapshot()
    expect(getHooksConfigFromSnapshot()).toEqual({})
  })
})
