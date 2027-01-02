import { afterAll, afterEach, beforeEach, expect, mock, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough, Writable } from 'node:stream'
import { fileURLToPath } from 'node:url'
import React from 'react'
import { renderSync } from '../ink/root.js'
import instances from '../ink/instances.js'
import { AlternateScreen } from '../ink/components/AlternateScreen.js'
import { Box, Text } from '../ink.js'
import { AppStoreContext, getDefaultAppState } from '../state/AppState.js'
import { createStore } from '../state/store.js'
import { enableConfigs } from '../utils/config.js'
import { resetSettingsCache } from '../utils/settings/settingsCache.js'

;(globalThis as { MACRO?: unknown }).MACRO ??= {
  VERSION: '0.0.0-test',
  BUILD_TIME: 'test',
  PACKAGE_URL: 'test',
}

let pickerOnSelect: ((log: unknown) => Promise<void>) | undefined

function LogSelectorStub(props: {
  onSelect: (log: unknown) => Promise<void>
}): React.ReactNode {
  pickerOnSelect = props.onSelect
  return <Text>PICKER-STUB</Text>
}

// Stand-in for the real REPL's fullscreen root: its own <AlternateScreen>
// wrapping a full-width Box (same shape as REPL's <AlternateScreen> root).
function ReplStub(): React.ReactNode {
  return (
    <AlternateScreen>
      <Box flexDirection="column" height={24} width="100%" flexShrink={0}>
        <Text>REPL-STUB</Text>
      </Box>
    </AlternateScreen>
  )
}

const logSelectorPath = fileURLToPath(
  new URL('../components/LogSelector.js', import.meta.url),
)
const conversationRecoveryPath = fileURLToPath(
  new URL('../utils/conversationRecovery.js', import.meta.url),
)
const replPath = fileURLToPath(new URL('./REPL.js', import.meta.url))
const sessionStoragePath = fileURLToPath(
  new URL('../utils/sessionStorage.js', import.meta.url),
)
// Spread the real modules into each mock so the rest of their exports keep
// working if Bun's per-process module mocks leak into other test files.
const logSelectorActual = await import('../components/LogSelector.js')
const conversationRecoveryActual = await import('../utils/conversationRecovery.js')
const replActual = await import('./REPL.js')
const sessionStorageActual = await import('../utils/sessionStorage.js')

const fakeLog = {
  sessionId: '00000000-0000-4000-8000-000000000001',
  fullPath: '/tmp/fake-session.jsonl',
  modified: new Date(),
  messageCount: 1,
  fileSize: 1,
  value: 0,
  isSidechain: false,
}

mock.module(logSelectorPath, () => ({
  ...logSelectorActual,
  LogSelector: LogSelectorStub,
}))
mock.module(conversationRecoveryPath, () => ({
  ...conversationRecoveryActual,
  loadConversationForResume: async () => ({
    messages: [],
    fileHistorySnapshots: undefined,
    contentReplacements: undefined,
    agentName: undefined,
    agentColor: undefined,
    sessionId: undefined,
    agentSetting: undefined,
    goalState: undefined,
    permissionMode: undefined,
    prePlanMode: undefined,
    planSlug: undefined,
    worktreeSession: undefined,
  }),
}))
mock.module(replPath, () => ({ ...replActual, REPL: ReplStub }))
mock.module(sessionStoragePath, () => ({
  ...sessionStorageActual,
  loadSameRepoMessageLogsProgressive: async () => ({
    logs: [fakeLog],
    allStatLogs: [fakeLog],
    nextIndex: 1,
  }),
}))

const { ResumeConversation } = await import('./ResumeConversation.js')

let savedEnv: Record<string, string | undefined>
let configDir: string

beforeEach(() => {
  pickerOnSelect = undefined
  savedEnv = {}
  for (const key of [
    'CLAUDE_CODE_NO_FLICKER',
    'USER_TYPE',
    'NODE_ENV',
    'CLAUDE_CONFIG_DIR',
  ]) {
    savedEnv[key] = process.env[key]
  }
  configDir = mkdtempSync(join(tmpdir(), 'claudium-resume-conversation-'))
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

function makeStdout(cols = 80, rows = 24): NodeJS.WriteStream {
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

function screenLines(ink: {
  frontFrame: {
    screen: { width: number; height: number; cells: Int32Array; charPool: { get(id: number): string } }
  }
}): string[] {
  const screen = ink.frontFrame.screen
  const lines: string[] = []
  for (let y = 0; y < screen.height; y++) {
    let line = ''
    for (let x = 0; x < screen.width; x++) {
      line += screen.charPool.get(screen.cells[(y * screen.width + x) * 2]!)
    }
    lines.push(line.trimEnd())
  }
  return lines
}

const settle = (ms = 200) => new Promise(resolve => setTimeout(resolve, ms))

function mountPicker() {
  const stdout = makeStdout()
  const writes = collectWrites(stdout)
  const stdin = makeStdin()
  const store = createStore(getDefaultAppState())
  const element = (
    <AppStoreContext.Provider value={store}>
      <ResumeConversation
        commands={[]}
        worktreePaths={[]}
        initialTools={[]}
        debug={false}
        thinkingConfig={{ type: 'disabled' }}
      />
    </AppStoreContext.Provider>
  )
  const app = renderSync(element, {
    stdout,
    stdin,
    patchConsole: false,
    exitOnCtrlC: false,
  })
  const ink = instances.get(stdout) as unknown as {
    frontFrame: {
      screen: { width: number; height: number; cells: Int32Array; charPool: { get(id: number): string } }
    }
  }
  return { app, stdout, writes, ink }
}

test('session picker renders inside StartupDialogFrame (alternate screen)', async () => {
  const { app, writes, ink } = mountPicker()
  try {
    await settle(300)
    expect(writes.some(w => w.includes('[?1049h'))).toBe(true)
    const lines = screenLines(ink)
    expect(lines.some(l => l.includes('PICKER-STUB'))).toBe(true)
    expect(typeof pickerOnSelect).toBe('function')
  } finally {
    app.unmount()
  }
  await settle(100)
  expect(writes.some(w => w.includes('[?1049l'))).toBe(true)
}, 20_000)

test('handoff to the REPL leaves StartupDialogFrame (no two-column shift)', async () => {
  const { app, ink } = mountPicker()
  try {
    await settle(300)
    expect(pickerOnSelect).toBeDefined()
    await pickerOnSelect!(fakeLog)
    await settle(300)
    const lines = screenLines(ink)
    const replRow = lines.findIndex(l => l.includes('REPL-STUB'))
    expect(replRow).toBeGreaterThanOrEqual(0)
    // Old bug: REPL nested in StartupDialogFrame's paddingX=2 box started at
    // column 2 (shifted right, right edge clipped). It must start at column 0.
    expect(lines[replRow]!.startsWith('REPL-STUB')).toBe(true)
  } finally {
    app.unmount()
  }
}, 20_000)

test('session picker stays inline when fullscreen is disabled', async () => {
  process.env.CLAUDE_CODE_NO_FLICKER = '0'
  const { app, writes, ink } = mountPicker()
  try {
    await settle(300)
    expect(writes.some(w => w.includes('[?1049h'))).toBe(false)
    const lines = screenLines(ink)
    // No StartupDialogFrame padding: picker content sits at column 0.
    expect(lines.some(l => l.startsWith('PICKER-STUB'))).toBe(true)
  } finally {
    app.unmount()
  }
}, 20_000)
