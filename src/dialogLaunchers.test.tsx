import { afterAll, afterEach, beforeEach, expect, mock, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough, Writable } from 'node:stream'
import { fileURLToPath } from 'node:url'
import React from 'react'
import { App } from './components/App.js'
import { StartupDialogFrame } from './components/StartupDialogFrame.js'
import { createStatsStore } from './context/stats.js'
import { renderSync } from './ink/root.js'
import { KeybindingSetup } from './keybindings/KeybindingProviderSetup.js'
import { getDefaultAppState } from './state/AppState.js'
import { enableConfigs } from './utils/config.js'
import { resetSettingsCache } from './utils/settings/settingsCache.js'

;(globalThis as { MACRO?: unknown }).MACRO ??= {
  VERSION: '0.0.0-test',
  BUILD_TIME: 'test',
  PACKAGE_URL: 'test',
}

function ResumeConversationStub(): React.ReactNode {
  return null
}

const capturedRenders: React.ReactNode[] = []
const interactiveHelpersPath = fileURLToPath(
  new URL('./interactiveHelpers.js', import.meta.url),
)
const resumeConversationPath = fileURLToPath(
  new URL('./screens/ResumeConversation.js', import.meta.url),
)

mock.module(interactiveHelpersPath, () => ({
  renderAndRun: async (_root: unknown, element: React.ReactNode) => {
    capturedRenders.push(element)
  },
  showSetupDialog: () => Promise.resolve(),
}))

mock.module(resumeConversationPath, () => ({
  ResumeConversation: ResumeConversationStub,
}))

const { launchResumeChooser } = await import('./dialogLaunchers.js')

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

function makeStdout(cols = 100, rows = 30): NodeJS.WriteStream {
  return Object.assign(
    new Writable({
      write(_chunk: unknown, _encoding: unknown, done: () => void) {
        done()
      },
    }),
    { columns: cols, rows, isTTY: true },
  ) as unknown as NodeJS.WriteStream
}

function makeStdin(): NodeJS.ReadStream {
  const stdin = new PassThrough() as unknown as NodeJS.ReadStream
  Object.assign(stdin, {
    isTTY: true,
    isRaw: false,
    setRawMode: () => {},
    ref: () => {},
    unref: () => {},
  })
  return stdin
}

function collectWrites(stdout: NodeJS.WriteStream): string[] {
  const writes: string[] = []
  const origWrite = stdout.write.bind(stdout)
  ;(stdout as any).write = (chunk: unknown, ...args: unknown[]) => {
    if (typeof chunk === 'string') writes.push(chunk)
    return origWrite(chunk as any, ...(args as [any]))
  }
  return writes
}

const settle = (ms = 200) => new Promise(resolve => setTimeout(resolve, ms))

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

test('launchResumeChooser wraps App and the resume picker in StartupDialogFrame', async () => {
  const element = await launchAndCapture()

  expect(element.type).toBe(StartupDialogFrame)
  const app = propsOf(element).children as React.ReactElement
  expect(app.type).toBe(App)
  const keybindingSetup = propsOf(app).children as React.ReactElement
  expect(keybindingSetup.type).toBe(KeybindingSetup)
  const resume = propsOf(keybindingSetup).children as React.ReactElement
  expect(resume.type).toBe(ResumeConversationStub)
  expect(propsOf(resume).worktreePaths).toEqual(['/repo', '/repo-worktree'])
  expect(propsOf(resume).debug).toBe(false)
})

test('launchResumeChooser enters the alternate screen when fullscreen is enabled', async () => {
  const element = await launchAndCapture()
  const stdout = makeStdout()
  const writes = collectWrites(stdout)
  const stdin = makeStdin()

  const app = renderSync(element, {
    stdout,
    stdin,
    patchConsole: false,
    exitOnCtrlC: false,
  })
  try {
    await settle(200)
    expect(writes.some(w => w.includes('[?1049h'))).toBe(true)
  } finally {
    app.unmount()
    app.cleanup()
  }
  await settle(100)
  expect(writes.some(w => w.includes('[?1049l'))).toBe(true)
}, 20_000)

test('launchResumeChooser stays inline when fullscreen is disabled', async () => {
  process.env.CLAUDE_CODE_NO_FLICKER = '0'
  const element = await launchAndCapture()
  const stdout = makeStdout()
  const writes = collectWrites(stdout)
  const stdin = makeStdin()

  const app = renderSync(element, {
    stdout,
    stdin,
    patchConsole: false,
    exitOnCtrlC: false,
  })
  try {
    await settle(150)
    expect(writes.some(w => w.includes('[?1049h'))).toBe(false)
  } finally {
    app.unmount()
    app.cleanup()
  }
})
