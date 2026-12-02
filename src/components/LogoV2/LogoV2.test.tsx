import { afterEach, beforeEach, expect, spyOn, test } from 'bun:test'
import { Writable } from 'node:stream'
import stripAnsi from 'strip-ansi'
import { getMainLoopModelOverride, setMainLoopModelOverride } from '../../bootstrap/state.js'
import type { FrameEvent } from '../../ink/frame.js'
import { renderSync } from '../../ink/root.js'
import { Box, Text } from '../../ink.js'
import { AppStoreContext, type AppState, getDefaultAppState, useAppState } from '../../state/AppState.js'
import { createStore } from '../../state/store.js'
import * as config from '../../utils/config.js'
import {
  getSessionSettingsCache,
  resetSettingsCache,
  setSessionSettingsCache,
} from '../../utils/settings/settingsCache.js'
import { OffscreenFreeze } from '../OffscreenFreeze.js'
import { LogoV2 } from './LogoV2.js'

const VERSION = '1.2.3-test'
const profiles = {
  main: { model: 'main-test', reasoningEffort: 'high' },
  advisor: { model: 'guide', reasoningEffort: 'max' },
}
let restore: () => void

beforeEach(() => {
  const env = {
    ANTHROPIC_MODEL: '',
    CLAUDE_CODE_ADVISOR_MODEL: '',
    CLAUDE_CODE_ADVISOR_EFFORT_LEVEL: '',
    CLAUDE_CODE_EFFORT_LEVEL: '',
    CLAUDE_CODE_FORCE_FULL_LOGO: '',
    CLAUDE_CODE_NO_FLICKER: '0',
    CLAUDE_CODE_TMUX_SESSION: '',
    DEMO_VERSION: VERSION,
    IS_DEMO: '1',
    NODE_ENV: 'test',
    USER_TYPE: 'external',
  }
  const savedEnv = Object.entries(env).map(([key]) => [key, process.env[key]] as const)
  Object.assign(process.env, env)
  const macro = Object.getOwnPropertyDescriptor(globalThis, 'MACRO')
  Object.assign(globalThis, { MACRO: { VERSION } })
  const cached = getSessionSettingsCache()
  setSessionSettingsCache({
    settings: { modelProfiles: {
      main: { reasoningEffort: 'stale' },
      advisor: { model: 'stale-advisor', reasoningEffort: 'stale' },
    } },
    errors: [],
  })
  const savedModel = getMainLoopModelOverride()
  setMainLoopModelOverride(null)
  config.enableConfigs()
  const globalConfig = spyOn(config, 'getGlobalConfig').mockReturnValue({
    ...config.getGlobalConfig(),
    lastReleaseNotesSeen: VERSION,
  })
  restore = () => {
    globalConfig.mockRestore()
    setMainLoopModelOverride(savedModel)
    if (cached) setSessionSettingsCache(cached)
    else resetSettingsCache()
    if (macro) Object.defineProperty(globalThis, 'MACRO', macro)
    else Reflect.deleteProperty(globalThis, 'MACRO')
    for (const [key, value] of savedEnv) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }
})

afterEach(() => restore())

function FrozenMessage() {
  const language = useAppState((s: AppState) => s.settings.language)
  return <OffscreenFreeze><Text>{`Message (${language ?? 'initial'})`}</Text></OffscreenFreeze>
}

function mountLogo(columns: number, overrides: Partial<AppState> = {}, scrollback = false) {
  const store = createStore<AppState>({
    ...getDefaultAppState(),
    mainLoopModel: 'main-test',
    effortValue: 'low',
    settings: { modelProfiles: profiles },
    ...overrides,
  })
  let frame = Promise.withResolvers<{ text: string; flickers: FrameEvent['flickers'] }>()
  let output = ''
  const stdout = Object.assign(new Writable({
    write(chunk, _encoding, done) {
      output += chunk.toString()
      done()
    },
  }), { columns, rows: scrollback ? 12 : 40, isTTY: scrollback }) as NodeJS.WriteStream
  const app = renderSync(
    <AppStoreContext.Provider value={store}>
      <Box flexDirection="column">
        <OffscreenFreeze><LogoV2 /></OffscreenFreeze>
        {scrollback && <FrozenMessage />}
        {scrollback && <Text>{'Transcript\n'.repeat(30).trimEnd()}</Text>}
      </Box>
    </AppStoreContext.Provider>,
    {
      stdout, patchConsole: false, exitOnCtrlC: false,
      onFrame({ flickers }) {
        frame.resolve({ text: stripAnsi(output), flickers })
        output = ''
      },
    },
  )
  return {
    initial: frame.promise,
    update(updater: (state: AppState) => AppState) {
      frame = Promise.withResolvers()
      store.setState(updater)
      return frame.promise
    },
    unmount() {
      stdout.isTTY = false
      app.unmount()
    },
  }
}

test.each([
  ['condensed', '', 80],
  ['compact', '1', 58],
  ['horizontal', '1', 100],
] as const)('%s layout refreshes effort without changing the model', async (layout, forceFull, columns) => {
  process.env.CLAUDE_CODE_FORCE_FULL_LOGO = forceFull
  const view = mountLogo(columns)
  try {
    const { text } = await view.initial
    expect(text).toContain('main-test(high) · guide(max)')
    expect(text.includes('API Usage Billing')).toBe(layout === 'condensed')
    const welcomeRow = text.split('\n').find(line => line.includes('Welcome back!'))
    expect(welcomeRow?.split('│').length).toBe(
      layout === 'condensed' ? undefined : layout === 'horizontal' ? 4 : 3,
    )
    const updated = await view.update(prev => ({
      ...prev,
      settings: { modelProfiles: {
        ...profiles,
        main: { ...profiles.main, reasoningEffort: 'medium' },
        advisor: { ...profiles.advisor, reasoningEffort: 'custom' },
      } },
    }))
    expect(updated.text).toContain('main-test(medium) · guide(custom)')
    expect(updated.text).not.toContain('stale')
  } finally {
    view.unmount()
  }
})

test('applies Advisor model mapping, effort overrides and explicit disable', async () => {
  process.env.CLAUDE_CODE_ADVISOR_MODEL = 'claude-sonnet-4-6'
  process.env.CLAUDE_CODE_ADVISOR_EFFORT_LEVEL = 'auto'
  process.env.CLAUDE_CODE_EFFORT_LEVEL = 'medium'
  setSessionSettingsCache({
    settings: { modelOverrides: { 'claude-sonnet-4-6': 'mapped-guide' } },
    errors: [],
  })
  const view = mountLogo(100)
  try {
    const { text } = await view.initial
    expect(text).toContain('main-test(medium) · mapped-guide · API Usage Billing')
    const updated = await view.update(prev => ({
      ...prev,
      settings: { modelProfiles: { ...profiles, advisor: { ...profiles.advisor, enabled: false } } },
    }))
    expect(updated.text).toContain('main-test(medium) · API Usage Billing')
    expect(updated.text).not.toContain('mapped-guide')
  } finally {
    view.unmount()
  }
})

test('keeps a missing published profile empty instead of using the global cache', async () => {
  const view = mountLogo(100, { settings: {} })
  try {
    const { text } = await view.initial
    expect(text).toContain('main-test(low) · API Usage Billing')
    expect(text).not.toContain('stale')
  } finally {
    view.unmount()
  }
})

test('splits billing onto a new line in the narrow condensed logo', async () => {
  const view = mountLogo(40, { settings: { modelProfiles: { main: profiles.main } } })
  try {
    const { text } = await view.initial
    const lines = text.split('\n')
    const modelRow = lines.findIndex(line => line.includes('main-test(high)'))
    expect(modelRow).toBeGreaterThanOrEqual(0)
    expect(lines[modelRow + 1]).toContain('API Usage Billing')
  } finally {
    view.unmount()
  }
})

test('truncates the main model before appending the Advisor in the full logo', async () => {
  process.env.CLAUDE_CODE_FORCE_FULL_LOGO = '1'
  const model = 'custom-provider-model-with-a-very-long-identifier'
  const view = mountLogo(54, { mainLoopModel: model, settings: { modelProfiles: profiles } })
  try {
    const { text } = await view.initial
    expect(text).toContain(`${`${model}(high)`.slice(0, 49)}…`)
    expect(text).toContain('guide(max)')
  } finally {
    view.unmount()
  }
})

test('refreshes the model in scrollback without invalidating other frozen content', async () => {
  process.env.CLAUDE_CODE_FORCE_FULL_LOGO = '1'
  process.env.NODE_ENV = 'production'
  const view = mountLogo(100, {}, true)
  try {
    expect((await view.initial).text.replaceAll(' ', '')).toContain('main-test(high)·guide(max)')
    const unrelated = await view.update(prev => ({
      ...prev,
      agent: 'new-agent',
      settings: { ...prev.settings, language: 'fr' },
    }))
    expect(unrelated.flickers).toEqual([])
    expect(unrelated.text).toBe('')

    const changed = await view.update(prev => ({
      ...prev,
      settings: { ...prev.settings, modelProfiles: {
        ...profiles,
        main: { ...profiles.main, reasoningEffort: 'medium' },
      } },
    }))
    expect(changed.flickers.map(flicker => flicker.reason)).toEqual(['offscreen'])
    const painted = changed.text.replaceAll(' ', '')
    expect(painted).toContain('main-test(medium)·guide(max)')
    expect(painted).toContain('@new-agent')
    expect(painted).toContain('Message(initial)')
    expect(painted).not.toContain('Message(fr)')
  } finally {
    view.unmount()
  }
})
