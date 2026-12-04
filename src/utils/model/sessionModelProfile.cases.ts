import { afterAll, beforeEach, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Writable } from 'node:stream'
import { createElement } from 'react'
import type { LocalJSXCommandContext } from '../../types/command.js'
import type { ModelProfile } from '../settings/types.js'

const cwd = process.cwd()
const home = mkdtempSync(join(tmpdir(), 'claudium-session-model-'))
const userFile = join(home, 'settings.json')
const projectFile = join(home, '.claude', 'settings.json')
process.chdir(home)
Object.assign(process.env, {
  HOME: home, CLAUDE_CONFIG_DIR: home, USER_TYPE: 'external',
  TEST_ENABLE_SESSION_PERSISTENCE: '1', CLAUDE_CODE_SKIP_PROMPT_HISTORY: '0',
})
mkdirSync(join(home, '.claude'))
const { getAllowedSettingSources, getSessionId, setAllowedSettingSources, setFlagSettingsInline, setMainLoopModelOverride } = await import('../../bootstrap/state.js')
const sources = getAllowedSettingSources()
const { getInitialSettings, getSettingsForSource, getSessionUserMainProfile, pinSessionUserMainProfile, setModelProfilePreview, setSessionUserMainProfile } = await import('../settings/settings.js')
const { resetSettingsCache } = await import('../settings/settingsCache.js')
const { resolveAppliedEffort } = await import('../effort.js')
const { getContextWindowForModel } = await import('../context.js')
const { getMainLoopModel, getSmallFastModel } = await import('./model.js')
const { getModelProfile, prepareMainModelProfile, saveModelProfiles } = await import('./modelProfiles.js')

beforeEach(() => {
  for (const key of ['ANTHROPIC_MODEL', 'ANTHROPIC_SMALL_FAST_MODEL', 'CLAUDE_CODE_EFFORT_LEVEL',
    'CLAUDE_CODE_MAX_CONTEXT_TOKENS', 'CLAUDE_CODE_USE_COWORK_PLUGINS']) delete process.env[key]
  writeFileSync(projectFile, '{}')
  writeFileSync(userFile, '{}')
  setAllowedSettingSources(sources)
  setFlagSettingsInline(null)
  setMainLoopModelOverride(null)
  setModelProfilePreview(undefined)
  setSessionUserMainProfile(undefined)
})

afterAll(() => {
  process.chdir(cwd)
  rmSync(home, { recursive: true, force: true })
})

function freshSession(patch?: ModelProfile) {
  const module = new URL('./modelProfiles.ts', import.meta.url).href
  const result = Bun.spawnSync([process.execPath, '-e', `
    import { getModelProfile, saveModelProfiles } from ${JSON.stringify(module)}
    ${patch ? `const { error } = saveModelProfiles({ main: ${JSON.stringify(patch)} }); if (error) throw error` : ''}
    console.log(JSON.stringify(getModelProfile('main')))
  `], { cwd: home, env: process.env, stderr: 'pipe', stdout: 'pipe' })
  expect(result.exitCode, result.stderr.toString()).toBe(0)
  return JSON.parse(result.stdout.toString())
}

test('a second process changes the startup default, not the active session model, effort or window', async () => {
  const a = { model: 'model-1', reasoningEffort: 'max', contextWindowTokens: 160_000 }
  const b = { model: 'model-2', reasoningEffort: 'xhigh', contextWindowTokens: 240_000 }
  writeFileSync(userFile, JSON.stringify({ modelProfiles: { main: { ...a, reasoningEffort: 'low' } } }))
  expect(getMainLoopModel()).toBe(a.model)
  process.env.ANTHROPIC_CUSTOM_MODEL_OPTION = a.model // Prevalidated, no network.
  const { enableConfigs } = await import('../config.js')
  enableConfigs()
  const { AppStoreContext, getDefaultAppState } = await import('../../state/AppState.js')
  const { createStore } = await import('../../state/store.js')
  const { onChangeAppState } = await import('../../state/onChangeAppState.js')
  const { applySettingsChange } = await import('../settings/applySettingsChange.js')
  const { renderSync } = await import('../../ink/root.js')
  const { call } = await import('../../commands/model/model.js')
  const store = createStore(getDefaultAppState(), onChangeAppState)
  async function command(args: string) {
    const done = Promise.withResolvers<string>()
    const node = await call(text => done.resolve(text ?? ''), {} as LocalJSXCommandContext, args)
    const app = renderSync(createElement(AppStoreContext.Provider, { value: store }, node), {
      stdout: new Writable({ write(_chunk, _encoding, cb) { cb() } }) as NodeJS.WriteStream,
      patchConsole: false, exitOnCtrlC: false,
    })
    try { return await done.promise } finally { app.unmount() }
  }
  expect(await command('model-1 max')).toContain('model-1 · 160K · max')
  expect(freshSession(b)).toEqual(b)
  resetSettingsCache()
  applySettingsChange('userSettings', store.setState)
  expect(store.getState().settings.modelProfiles?.main).toEqual(a)
  expect(await command('')).toContain('model-1 · 160K · max')
  expect(getSettingsForSource('userSettings')?.modelProfiles?.main).toEqual(b)
  expect(getModelProfile('main')).toEqual(a)
  expect(getMainLoopModel()).toBe(a.model)
  expect(getSmallFastModel()).toBe(a.model)
  process.env.ANTHROPIC_MODEL = 'provider-default'
  expect(getSmallFastModel()).toBe(a.model)
  delete process.env.ANTHROPIC_MODEL
  expect(resolveAppliedEffort(a.model, undefined)).toBe('max')
  expect(getContextWindowForModel(a.model)).toBe(160_000)
  expect(freshSession()).toEqual(b)
})

test('resuming without /model keeps the inherited main profile after another process changes the default', async () => {
  const a = { model: 'model-a', reasoningEffort: 'max', contextWindowTokens: 160_000 }
  const b = { model: 'model-b', reasoningEffort: 'xhigh', contextWindowTokens: 240_000 }
  const projectWindow = 180_000
  writeFileSync(userFile, JSON.stringify({ modelProfiles: { main: a } }))
  writeFileSync(projectFile, JSON.stringify({ modelProfiles: { main: { contextWindowTokens: projectWindow } } }))
  const { createUserMessage, createAssistantMessage } = await import('../messages.js')
  const { recordTranscript, flushSessionStorage } = await import('../sessionStorage.js')
  const { loadConversationForResume } = await import('../conversationRecovery.js')
  await recordTranscript([
    createUserMessage({ content: 'Old turn' }),
    createAssistantMessage({ content: 'Old reply' }),
  ])
  await flushSessionStorage()
  const resumed = await loadConversationForResume(getSessionId(), undefined)
  expect(resumed).toMatchObject({ sessionId: getSessionId() })
  expect(getModelProfile('main')).toEqual({ ...a, contextWindowTokens: projectWindow })

  writeFileSync(projectFile, '{}')
  expect(freshSession(b)).toEqual(b)
  resetSettingsCache()
  expect(getMainLoopModel()).toBe(a.model)
  expect(getSmallFastModel()).toBe(a.model)
  expect(resolveAppliedEffort(a.model, undefined)).toBe(a.reasoningEffort)
  expect(getContextWindowForModel(a.model)).toBe(a.contextWindowTokens)
  expect(getSettingsForSource('userSettings')?.modelProfiles?.main).toEqual(b)
  setMainLoopModelOverride('cli-model')
  const continued = await loadConversationForResume(undefined, undefined)
  expect(continued).toMatchObject({ sessionId: getSessionId() })
  expect(getMainLoopModel()).toBe('cli-model')
  expect(getModelProfile('main')).toEqual(a)
  expect(freshSession()).toEqual(b)
})

test('pinning respects disabled user settings and a previously empty profile', () => {
  setAllowedSettingSources(['projectSettings'])
  pinSessionUserMainProfile()
  expect(getSessionUserMainProfile()).toBeUndefined()

  setAllowedSettingSources(sources)
  process.env.ANTHROPIC_MODEL = 'env-model'
  pinSessionUserMainProfile()
  writeFileSync(userFile, JSON.stringify({ modelProfiles: { main: { model: 'other', reasoningEffort: 'xhigh' } } }))
  resetSettingsCache()
  pinSessionUserMainProfile()
  expect(getModelProfile('main')).toEqual({})
  expect(getMainLoopModel()).toBe('env-model')
})

test('only the user main layer is pinned; higher layers, other scopes and overrides stay live', () => {
  const main = { model: 'user-main', reasoningEffort: 'max' }
  expect(saveModelProfiles({ main }).error).toBeNull()
  const advisor = { model: 'guide', reasoningEffort: 'guided' }
  writeFileSync(userFile, JSON.stringify({ modelProfiles: { main: { model: 'other' }, advisor }, language: 'French' }))
  writeFileSync(projectFile, JSON.stringify({ modelProfiles: { main: { contextWindowTokens: 90_000 }, subagent: { model: 'worker' } } }))
  setFlagSettingsInline({ modelProfiles: { main: { reasoningEffort: 'flag-effort' } }, availableModels: ['user-main'] })
  resetSettingsCache()
  pinSessionUserMainProfile()
  expect(getModelProfile('main')).toEqual({ ...main, contextWindowTokens: 90_000, reasoningEffort: 'flag-effort' })
  expect(getInitialSettings().language).toBe('French')
  expect(getModelProfile('advisor')).toEqual(advisor)
  expect(getSmallFastModel()).toBe('worker')
  process.env.ANTHROPIC_SMALL_FAST_MODEL = 'fast'
  expect(getSmallFastModel()).toBe('fast')
  process.env.CLAUDE_CODE_EFFORT_LEVEL = 'env-effort'
  expect(resolveAppliedEffort(main.model, undefined)).toBe('env-effort')
  expect(resolveAppliedEffort(main.model, undefined, { requestOverride: null })).toBeUndefined()
  setFlagSettingsInline({ availableModels: ['different'] })
  resetSettingsCache()
  expect(() => getMainLoopModel()).toThrow('not available')
  setAllowedSettingSources(['projectSettings'])
  resetSettingsCache()
  expect(getModelProfile('main')).toEqual({ contextWindowTokens: 90_000 })
})

test('profile previews stay local until confirmed and cancel never rolls another session back', () => {
  const a = { model: 'a', reasoningEffort: 'max' }
  const b = { model: 'b', reasoningEffort: 'xhigh', contextWindowTokens: 240_000 }
  expect(saveModelProfiles({ main: a }).error).toBeNull()
  const main = prepareMainModelProfile({ reasoningEffort: 'low' })
  if (!main.success) throw main.error
  const draft = { main: main.data, advisor: { reasoningEffort: 'medium' } }
  setModelProfilePreview(draft)
  expect(getModelProfile('main')).toEqual({ model: 'a', reasoningEffort: 'low' })
  expect(freshSession()).toEqual(a)
  expect(freshSession(b)).toEqual(b)
  writeFileSync(userFile, JSON.stringify({ modelProfiles: { main: b, advisor: { model: 'guide-b' } } }))
  resetSettingsCache()
  expect(getModelProfile('advisor')).toEqual({ model: 'guide-b', reasoningEffort: 'medium' })
  setModelProfilePreview(undefined)
  expect(getModelProfile('main')).toEqual(a)
  expect(getModelProfile('advisor')).toEqual({ model: 'guide-b' })
  expect(getSettingsForSource('userSettings')?.modelProfiles?.main).toEqual(b)

  setModelProfilePreview(draft)
  expect(saveModelProfiles(draft).error).toBeNull()
  setModelProfilePreview(undefined)
  expect(freshSession()).toEqual(draft.main)
  expect(getSettingsForSource('userSettings')?.modelProfiles?.advisor).toEqual({ model: 'guide-b', reasoningEffort: 'medium' })
})

test('explicit teammate inheritance follows the effective leader, not the teammate default', async () => {
  const { enableConfigs, saveGlobalConfig } = await import('../config.js')
  const { resolveTeammateModel } = await import('../../tools/shared/spawnMultiAgent.js')
  enableConfigs()
  saveGlobalConfig(config => ({ ...config, teammateDefaultModel: 'teammate' }))
  expect(saveModelProfiles({ main: { model: 'leader' } }).error).toBeNull()
  expect(resolveTeammateModel('inherit', null)).toBe('leader')
  expect(resolveTeammateModel('inherit', 'override')).toBe('override')
  expect(resolveTeammateModel(undefined, null)).toBe('teammate')
})

test('partial edits keep local fields, failed saves leave the selection alone, and default releases it', () => {
  const main = { model: 'a', reasoningEffort: 'max' }
  expect(saveModelProfiles({ main }).error).toBeNull()
  // Simulate a save before the watcher has even invalidated the parsed-file cache.
  const other = { model: 'b', reasoningEffort: 'xhigh', contextWindowTokens: 240_000 }
  const advisor = { model: 'guide' }
  const external = JSON.stringify({ modelProfiles: { main: other, advisor } })
  writeFileSync(userFile, external)
  expect(saveModelProfiles({ main: { model: 'a2' } }).error).toBeNull()
  expect(getSettingsForSource('userSettings')?.modelProfiles).toEqual({ main: { ...main, model: 'a2' }, advisor })
  expect(saveModelProfiles({ main: { contextWindowTokens: Infinity } }).error).not.toBeNull()
  expect(getSettingsForSource('userSettings')?.modelProfiles?.main).toEqual({ ...main, model: 'a2' })
  writeFileSync(userFile, '{')
  expect(saveModelProfiles({ main: { model: 'unsaved' } }).error).not.toBeNull()
  resetSettingsCache()
  expect(getMainLoopModel()).toBe('a2')
  writeFileSync(userFile, external)
  expect(saveModelProfiles({ main: null }).error).toBeNull()
  expect(getModelProfile('main')).toEqual({ reasoningEffort: 'xhigh', contextWindowTokens: 240_000 })
  writeFileSync(userFile, external)
  resetSettingsCache()
  expect(getMainLoopModel()).toBe('b')
})
