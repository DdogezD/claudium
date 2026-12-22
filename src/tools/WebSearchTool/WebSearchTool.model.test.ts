import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import {
  getSessionSettingsCache,
  setSessionSettingsCache,
} from '../../utils/settings/settingsCache.js'
import type { SettingsWithErrors } from '../../utils/settings/validation.js'
import { resolveWebSearchModel } from './WebSearchTool.js'

;(globalThis as any).MACRO ??= {
  VERSION: '0.0.0-test',
  BUILD_TIME: 'test',
  PACKAGE_URL: 'test',
}

const savedEnv = process.env.CLAUDE_CODE_WEB_SEARCH_MODEL
let savedCache: SettingsWithErrors | null = null

beforeEach(() => {
  savedCache = getSessionSettingsCache()
  setSessionSettingsCache({ settings: {}, errors: [] })
  delete process.env.CLAUDE_CODE_WEB_SEARCH_MODEL
})

afterEach(() => {
  if (savedEnv === undefined) delete process.env.CLAUDE_CODE_WEB_SEARCH_MODEL
  else process.env.CLAUDE_CODE_WEB_SEARCH_MODEL = savedEnv
  setSessionSettingsCache(savedCache ?? { settings: {}, errors: [] })
})

describe('resolveWebSearchModel', () => {
  test('uses CLAUDE_CODE_WEB_SEARCH_MODEL when set', () => {
    process.env.CLAUDE_CODE_WEB_SEARCH_MODEL = '  custom-search-model  '
    expect(
      resolveWebSearchModel({ options: { mainLoopModel: 'main-model' } }),
    ).toBe('custom-search-model')
  })

  test('applies configured model overrides to the env model', () => {
    process.env.CLAUDE_CODE_WEB_SEARCH_MODEL = 'claude-sonnet-4-6'
    setSessionSettingsCache({
      settings: { modelOverrides: { 'claude-sonnet-4-6': 'mapped-model' } },
      errors: [],
    })
    expect(
      resolveWebSearchModel({ options: { mainLoopModel: 'main-model' } }),
    ).toBe('mapped-model')
  })

  test('falls back to the subagent profile model when env is unset or blank', () => {
    setSessionSettingsCache({
      settings: { modelProfiles: { subagent: { model: 'sub-model' } } },
      errors: [],
    })
    expect(
      resolveWebSearchModel({ options: { mainLoopModel: 'main-model' } }),
    ).toBe('sub-model')

    process.env.CLAUDE_CODE_WEB_SEARCH_MODEL = '   '
    expect(
      resolveWebSearchModel({ options: { mainLoopModel: 'main-model' } }),
    ).toBe('sub-model')
  })

  test('falls back to the main loop model when nothing else is configured', () => {
    expect(
      resolveWebSearchModel({ options: { mainLoopModel: 'main-model' } }),
    ).toBe('main-model')
  })
})
