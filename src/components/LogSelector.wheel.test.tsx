import { afterEach, beforeEach, expect, test } from 'bun:test'
import { PassThrough, Writable } from 'node:stream'
import React from 'react'
import { enableConfigs } from '../utils/config.js'
import { renderSync } from '../ink/root.js'
import instances from '../ink/instances.js'
import { AlternateScreen } from '../ink/components/AlternateScreen.js'
import { AppStoreContext, getDefaultAppState } from '../state/AppState.js'
import { createStore } from '../state/store.js'
import { getMemoryFiles } from '../utils/claudemd.js'
import { resetSettingsCache } from '../utils/settings/settingsCache.js'
import { KeybindingSetup } from '../keybindings/KeybindingProviderSetup.js'
import { LogSelector } from './LogSelector.js'

;(globalThis as { MACRO?: unknown }).MACRO ??= {
  VERSION: '0.0.0-test',
  BUILD_TIME: 'test',
  PACKAGE_URL: 'test',
}

beforeEach(async () => {
  process.env.CLAUDE_CODE_NO_FLICKER = '1'
  process.env.USER_TYPE = 'external'
  process.env.NODE_ENV = 'test'
  enableConfigs()
  resetSettingsCache()
  await getMemoryFiles()
})

type InkLike = {
  setAltScreenActive(active: boolean, mouseTracking?: boolean): void
  frontFrame: {
    screen: {
      width: number
      height: number
      cells: Int32Array
      charPool: { get(id: number): string }
    }
  }
}

let cleanupFns: Array<() => void> = []

afterEach(() => {
  for (const fn of cleanupFns.splice(0)) fn()
})

function makeStdout(): NodeJS.WriteStream {
  return Object.assign(
    new Writable({ write(_c: unknown, _e: unknown, done: () => void) { done() } }),
    { columns: 100, rows: 40, isTTY: true },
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

function screenLines(ink: InkLike): string[] {
  const s = ink.frontFrame.screen
  const lines: string[] = []
  for (let y = 0; y < s.height; y++) {
    let line = ''
    for (let x = 0; x < s.width; x++) {
      line += s.charPool.get(s.cells[(y * s.width + x) * 2]!)
    }
    lines.push(line.trimEnd())
  }
  return lines
}

const WHEEL_DOWN = '\x1b[<65;1;1m'
const WHEEL_UP = '\x1b[<64;1;1m'

async function settle(ms = 200): Promise<void> {
  await new Promise(resolve => setTimeout(resolve, ms))
}

function makeLogs() {
  const now = Date.now()
  const cwd = process.cwd()
  return Array.from({ length: 12 }, (_, i) => ({
    date: '2026-12-2' + (i % 10),
    messages: [],
    fullPath: `${cwd}/fake-log-${i}.jsonl`,
    value: i,
    messageCount: 1,
    created: new Date(now - i * 60_000),
    modified: new Date(now - i * 60_000),
    firstPrompt: `session-${i}`,
    isLite: true,
    sessionId: `00000000-0000-0000-0000-00000000000${i}`,
    isSidechain: false,
    projectPath: cwd,
  })) as never[]
}

function mountLogSelector() {
  const store = createStore(getDefaultAppState())
  const stdout = makeStdout()
  const stdin = makeStdin()
  const element = (
    <AppStoreContext.Provider value={store}>
      <KeybindingSetup>
        <AlternateScreen mouseTracking={true}>
          <LogSelector
            logs={makeLogs()}
            maxHeight={24}
            forceWidth={100}
            onSelect={() => {}}
            onCancel={() => {}}
          />
        </AlternateScreen>
      </KeybindingSetup>
    </AppStoreContext.Provider>
  )
  const app = renderSync(element, {
    stdout,
    stdin,
    patchConsole: false,
    exitOnCtrlC: false,
  })
  cleanupFns.push(() => app.unmount())
  const ink = instances.get(stdout) as unknown as InkLike
  return {
    ink,
    rerender: () => app.rerender(element),
    send: (input: string) => stdin.write(input),
  }
}

function focusedLine(ink: InkLike): string {
  return screenLines(ink).find(l => l.includes('❯')) ?? ''
}

test('wheel scrolls the resume session list', async () => {
  const view = mountLogSelector()
  await settle(400)
  view.ink.setAltScreenActive(true, true)
  view.rerender()
  await settle(600)

  expect(focusedLine(view.ink)).toContain('session-0')

  view.send(WHEEL_DOWN)
  await settle(300)
  expect(focusedLine(view.ink)).toContain('session-1')

  view.send(WHEEL_UP)
  await settle(300)
  expect(focusedLine(view.ink)).toContain('session-0')

  view.send(WHEEL_DOWN.repeat(3))
  await settle(400)
  expect(focusedLine(view.ink)).toContain('session-3')
}, 20_000)
