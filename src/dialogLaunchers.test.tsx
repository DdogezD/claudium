import { afterAll, afterEach, beforeEach, expect, mock, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import React from 'react'
import { App } from './components/App.js'
import { createStatsStore } from './context/stats.js'
import { KeybindingSetup } from './keybindings/KeybindingProviderSetup.js'
import { getDefaultAppState } from './state/AppState.js'
import { enableConfigs } from './utils/config.js'
import { resetSettingsCache } from './utils/settings/settingsCache.js'

;(globalThis as { MACRO?: unknown }).MACRO ??= {
  VERSION: '0.0.0-test',
  BUILD_TIME: 'test',
  PACKAGE_URL: 'test',
}

const capturedRenders: React.ReactNode[] = []
const interactiveHelpersPath = fileURLToPath(
  new URL('./interactiveHelpers.js', import.meta.url),
)

mock.module(interactiveHelpersPath, () => ({
  renderAndRun: async (_root: unknown, element: React.ReactNode) => {
    capturedRenders.push(element)
  },
  showSetupDialog: () => Promise.resolve(),
}))

const { launchResumeChooser } = await import('./dialogLaunchers.js')
const { ResumeConversation } = await import('./screens/ResumeConversation.js')

let savedEnv: Record<string, string | undefined>
let configDir: string

beforeEach(() => {
  capturedRenders.length = 0
  savedEnv = {}
  for (const key of [
    'CLAUDE_CODE_NO_FLICKER',
    'USER_TYPE',
    'NODE_ENV',
    'CLAUDE_CONFIG_DIR',
  ]) {
    savedEnv[key] = process.env[key]
  }
  configDir = mkdtempSync(join(tmpdir(), 'claudium-dialog-launchers-'))
  process.env.CLAUDE_CONFIG_DIR = configDir
  process.env.CLAUDE_CODE_NO_FLICKER = '1'
  process.env.USER_TYPE = 'external'
  process.env.NODE_ENV = 'test'
  enableConfigs()
  resetSettingsCache()
})

afterEach(() => {
  for (const [key, value] of Object.entries(savedEnv)) {
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
  rmSync(configDir, { recursive: true, force: true })
})

afterAll(() => {
  mock.restore()
})

type ElementProps = { children?: React.ReactNode; [key: string]: unknown }

function propsOf(element: React.ReactNode): ElementProps {
  return (element as React.ReactElement<ElementProps>).props
}

async function launchAndCapture(): Promise<React.ReactElement> {
  const root = {
    render: () => {},
    unmount: () => {},
    waitUntilExit: async () => {},
  }
  const resumeProps = {
    commands: [],
    initialTools: [],
    debug: false,
    thinkingConfig: { type: 'disabled' },
  } as never
  await launchResumeChooser(
    root,
    {
      getFpsMetrics: () => undefined,
      stats: createStatsStore(),
      initialState: getDefaultAppState(),
    },
    Promise.resolve(['/repo', '/repo-worktree']),
    resumeProps,
  )
  expect(capturedRenders).toHaveLength(1)
  return capturedRenders[0] as React.ReactElement
}

test('launchResumeChooser wraps the resume picker in App and KeybindingSetup (no StartupDialogFrame)', async () => {
  const element = await launchAndCapture()

  // StartupDialogFrame lives inside ResumeConversation only for the picker
  // states; wrapping the whole launcher would keep the REPL inside the
  // frame's paddingX=2 box after selection (fullscreen REPL shifts 2 cols).
  expect(element.type).toBe(App)
  const keybindingSetup = propsOf(element).children as React.ReactElement
  expect(keybindingSetup.type).toBe(KeybindingSetup)
  const resume = propsOf(keybindingSetup).children as React.ReactElement
  expect(resume.type).toBe(ResumeConversation)
  expect(propsOf(resume).worktreePaths).toEqual(['/repo', '/repo-worktree'])
  expect(propsOf(resume).debug).toBe(false)
})
