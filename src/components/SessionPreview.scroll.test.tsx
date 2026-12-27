import { afterEach, beforeEach, expect, test } from 'bun:test'
import { PassThrough, Writable } from 'node:stream'
import React from 'react'
import { enableConfigs } from '../utils/config.js'
import { renderSync } from '../ink/root.js'
import instances from '../ink/instances.js'
import { AlternateScreen } from '../ink/components/AlternateScreen.js'
import type { ScrollBoxHandle } from '../ink/components/ScrollBox.js'
import { AppStoreContext, getDefaultAppState } from '../state/AppState.js'
import { createStore } from '../state/store.js'
import { getMemoryFiles } from '../utils/claudemd.js'
import { resetSettingsCache } from '../utils/settings/settingsCache.js'
import { KeybindingSetup } from '../keybindings/KeybindingProviderSetup.js'
import { FullscreenLayout } from './FullscreenLayout.js'
import { SessionPreview } from './SessionPreview.js'
import type { LogOption } from '../types/logs.js'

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
  dispatchClick(col: number, row: number): boolean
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
    { columns: 100, rows: 24, isTTY: true },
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

async function settle(ms = 200): Promise<void> {
  await new Promise(resolve => setTimeout(resolve, ms))
}

function makeLogWithMessages(): LogOption {
  const now = Date.now()
  const messages = Array.from({ length: 40 }, (_, i) => ({
    type: 'user',
    uuid: `00000000-0000-0000-0000-00000003${String(i).padStart(4, '0')}`,
    timestamp: new Date(now - (40 - i) * 60_000).toISOString(),
    isMeta: false,
    message: { role: 'user', content: `preview-message-${i}` },
  })) as never[]
  return {
    date: '2026-12-27',
    messages,
    fullPath: `${process.cwd()}/fake-log.jsonl`,
    value: 0,
    messageCount: messages.length,
    created: new Date(now - 40 * 60_000),
    modified: new Date(now),
    firstPrompt: 'session-0',
    isSidechain: false,
    sessionId: '00000000-0000-0000-0000-000000000099',
  } as never
}

test('session preview scrolls inside the fullscreen modal', async () => {
  const store = createStore(getDefaultAppState())
  const stdout = makeStdout()
  const stdin = makeStdin()
  const scrollRef = React.createRef<ScrollBoxHandle>()
  const modalScrollRef = React.createRef<ScrollBoxHandle>()
  const log = makeLogWithMessages()
  const element = (
    <AppStoreContext.Provider value={store}>
      <KeybindingSetup>
        <AlternateScreen mouseTracking={true}>
          <FullscreenLayout
            scrollRef={scrollRef}
            modalScrollRef={modalScrollRef}
            scrollable={<></>}
            modal={
              <SessionPreview log={log} onExit={() => {}} onSelect={() => {}} />
            }
            bottom={<></>}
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
  await settle(300)
  ink.setAltScreenActive(true, true)
  app.rerender(element)
  await settle(400)

  const handle = modalScrollRef.current
  expect(handle).not.toBeNull()
  expect(handle!.getScrollHeight()).toBeGreaterThan(
    handle!.getViewportHeight(),
  )

  // Footer hints survive while the message body scrolls.
  expect(screenLines(ink).some(l => l.includes('to cancel'))).toBe(true)
  handle!.scrollBy(5)
  await settle(250)
  expect(handle!.getScrollTop()).toBeGreaterThan(0)
}, 20_000)
