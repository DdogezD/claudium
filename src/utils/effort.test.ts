import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import {
  getSessionSettingsCache,
  setSessionSettingsCache,
} from './settings/settingsCache.js'
import type { SettingsWithErrors } from './settings/validation.js'
import {
  getAdvisorEffortEnvOverride,
  getSubagentEffortEnvOverride,
} from './effort.js'

const ENV_KEYS = [
  'CLAUDE_CODE_SUBAGENT_EFFORT',
  'CLAUDE_CODE_SUBAGENT_EFFORT_LEVEL',
  'CLAUDE_CODE_ADVISOR_EFFORT',
  'CLAUDE_CODE_ADVISOR_EFFORT_LEVEL',
] as const
const saved = new Map<string, string | undefined>()
let savedCache: SettingsWithErrors | null = null

beforeEach(() => {
  savedCache = getSessionSettingsCache()
  setSessionSettingsCache({ settings: {}, errors: [] })
  for (const key of ENV_KEYS) {
    saved.set(key, process.env[key])
    delete process.env[key]
  }
})

afterEach(() => {
  for (const key of ENV_KEYS) {
    const value = saved.get(key)
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
  saved.clear()
  if (savedCache === null) {
    setSessionSettingsCache({ settings: {}, errors: [] })
  } else {
    setSessionSettingsCache(savedCache)
  }
})

describe('getSubagentEffortEnvOverride', () => {
  test('new env name takes effect', () => {
    process.env.CLAUDE_CODE_SUBAGENT_EFFORT = 'high'
    expect(getSubagentEffortEnvOverride()).toBe('high')
  })

  test('falls back to legacy env name when new is unset or empty', () => {
    process.env.CLAUDE_CODE_SUBAGENT_EFFORT_LEVEL = 'low'
    expect(getSubagentEffortEnvOverride()).toBe('low')

    process.env.CLAUDE_CODE_SUBAGENT_EFFORT = '   '
    expect(getSubagentEffortEnvOverride()).toBe('low')
  })

  test('new env name wins when both are set', () => {
    process.env.CLAUDE_CODE_SUBAGENT_EFFORT = 'max'
    process.env.CLAUDE_CODE_SUBAGENT_EFFORT_LEVEL = 'low'
    expect(getSubagentEffortEnvOverride()).toBe('max')
  })

  test('unset and auto explicitly cancel the override with null', () => {
    for (const value of ['unset', 'auto', 'AUTO', 'Unset']) {
      process.env.CLAUDE_CODE_SUBAGENT_EFFORT = value
      expect(getSubagentEffortEnvOverride()).toBeNull()
    }
  })

  test('inherit means no override (undefined)', () => {
    process.env.CLAUDE_CODE_SUBAGENT_EFFORT = 'inherit'
    expect(getSubagentEffortEnvOverride()).toBeUndefined()
  })

  test('numeric values are parsed', () => {
    process.env.CLAUDE_CODE_SUBAGENT_EFFORT = '1200'
    expect(getSubagentEffortEnvOverride()).toBe('1200')
  })
})

describe('getAdvisorEffortEnvOverride', () => {
  test('new env name takes effect', () => {
    process.env.CLAUDE_CODE_ADVISOR_EFFORT = 'medium'
    expect(getAdvisorEffortEnvOverride()).toBe('medium')
  })

  test('falls back to legacy env name when new is unset or empty', () => {
    process.env.CLAUDE_CODE_ADVISOR_EFFORT_LEVEL = 'low'
    expect(getAdvisorEffortEnvOverride()).toBe('low')

    process.env.CLAUDE_CODE_ADVISOR_EFFORT = ''
    expect(getAdvisorEffortEnvOverride()).toBe('low')
  })

  test('new env name wins when both are set', () => {
    process.env.CLAUDE_CODE_ADVISOR_EFFORT = 'max'
    process.env.CLAUDE_CODE_ADVISOR_EFFORT_LEVEL = 'low'
    expect(getAdvisorEffortEnvOverride()).toBe('max')
  })

  test('unset and auto return null, inherit returns undefined', () => {
    process.env.CLAUDE_CODE_ADVISOR_EFFORT = 'auto'
    expect(getAdvisorEffortEnvOverride()).toBeNull()
    process.env.CLAUDE_CODE_ADVISOR_EFFORT = 'inherit'
    expect(getAdvisorEffortEnvOverride()).toBeUndefined()
  })
})
