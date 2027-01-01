import { afterEach, beforeEach, expect, mock, spyOn, test } from 'bun:test'
import { PassThrough, Writable } from 'node:stream'
import React from 'react'
import { renderSync } from '../../ink/root.js'
import instances from '../../ink/instances.js'
import { AlternateScreen } from '../../ink/components/AlternateScreen.js'
import type { ScrollBoxHandle } from '../../ink/components/ScrollBox.js'
import type { DOMElement } from '../../ink/dom.js'
import { FullscreenLayout } from '../../components/FullscreenLayout.js'
import { ScrollKeybindingHandler } from '../../components/ScrollKeybindingHandler.js'
import { KeybindingSetup } from '../../keybindings/KeybindingProviderSetup.js'
import { AppStoreContext, getDefaultAppState } from '../../state/AppState.js'
import { createStore } from '../../state/store.js'
import { enableConfigs } from '../../utils/config.js'
import { saveCacheSafeParams } from '../../utils/forkedAgent.js'
import { resetSettingsCache } from '../../utils/settings/settingsCache.js'
import { getMemoryFiles } from '../../utils/claudemd.js'
import * as sideQuestion from '../../utils/sideQuestion.js'
import { asSystemPrompt } from '../../utils/systemPromptType.js'
import { call } from './btw.js'

;(globalThis as { MACRO?: unknown }).MACRO ??= {
  VERSION: '0.0.0-test',
  BUILD_TIME: 'test',
  PACKAGE_URL: 'test',
}

let savedEnv: Map<string, string | undefined>

beforeEach(async () => {
  savedEnv = new Map()
  for (const key of ['CLAUDE_CODE_NO_FLICKER', 'USER_TYPE', 'NODE_ENV']) {
    savedEnv.set(key, process.env[key])
  }
  process.env.CLAUDE_CODE_NO_FLICKER = '1'
  process.env.USER_TYPE = 'external'
  process.env.NODE_ENV = 'test'
  enableConfigs()
  resetSettingsCache()
  await getMemoryFiles()
  saveCacheSafeParams({
    systemPrompt: asSystemPrompt([]),
    userContext: {},
    systemContext: {},
    toolUseContext: {} as never,
    forkContextMessages: [],
  })
})

afterEach(() => {
  for (const [key, value] of savedEnv) {
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
  mock.restore()
  saveCacheSafeParams(null)
})

type InkLike = {
  setAltScreenActive(active: boolean, mouseTracking?: boolean): void
  dispatchClick(col: number, row: number): boolean
  rootNode: DOMElement
  frontFrame: {
    screen: {
      width: number
      height: number
      cells: Int32Array
      charPool: { get(id: number): string }
    }
  }
}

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

async function settle(ms = 150): Promise<void> {
  await new Promise(resolve => setTimeout(resolve, ms))
}

async function waitFor(predicate: () => boolean, timeoutMs = 4000): Promise<void> {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    if (predicate()) return
    await settle(50)
  }
  throw new Error('waitFor timed out')
}

function findScrollNode(node: DOMElement): DOMElement | null {
  if (node.style?.overflowY === 'scroll') return node
  for (const child of node.childNodes) {
    if (child.nodeName === '#text') continue
    const found = findScrollNode(child as DOMElement)
    if (found) return found
  }
  return null
}

const LONG_REPLY = Array.from({ length: 40 }, (_, i) => `para ${i}`).join('\n\n')

async function makeBtwElement() {
  spyOn(sideQuestion, 'runSideQuestion').mockResolvedValue({
    response: LONG_REPLY,
    usage: {} as never,
  })
  return call(() => {}, { messages: [] } as never, 'question')
}

test('fullscreen modal /btw caps the answer body and scrolls it with arrows, wheel, and PgDn', async () => {
  const stdout = makeStdout(100, 30)
  const stdin = makeStdin()
  const store = createStore(getDefaultAppState())
  const transcriptRef = React.createRef<ScrollBoxHandle>()
  const modalScrollRef = React.createRef<ScrollBoxHandle>()
  const btw = await makeBtwElement()
  const element = (
    <AppStoreContext.Provider value={store}>
      <KeybindingSetup>
        <AlternateScreen mouseTracking={true}>
          <ScrollKeybindingHandler scrollRef={modalScrollRef} isActive={true} />
          <FullscreenLayout
            scrollRef={transcriptRef}
            modalScrollRef={modalScrollRef}
            scrollable={<></>}
            bottom={<></>}
            modal={btw}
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
  try {
    await settle(250)
    const ink = instances.get(stdout) as unknown as InkLike
    ink.setAltScreenActive(true, true)
    app.rerender(element)
    await waitFor(() =>
      screenLines(ink).some(l => l.includes('para 0')),
    )

    const handle = modalScrollRef.current
    expect(handle).not.toBeNull()
    expect(handle!.getScrollHeight()).toBeGreaterThan(handle!.getViewportHeight())

    // Overflowing body advertises scrolling.
    await waitFor(() =>
      screenLines(ink).some(l => l.includes('↑/↓ to scroll')),
    )

    // ↓ scrolls via the focused root Box's onKeyDown handler.
    stdin.write('\x1b[B')
    await waitFor(() => handle!.getScrollTop() > 0)
    await settle(200)
    const afterDown = screenLines(ink)
    expect(afterDown.some(l => l.includes('para 0'))).toBe(false)

    // Wheel and PgDn reach the body through the modal slot's scroll ref.
    handle!.scrollTo(0)
    await settle(150)
    stdin.write('\x1b[<65;1;1m')
    await waitFor(() => handle!.getScrollTop() > 0)

    handle!.scrollTo(0)
    await settle(150)
    stdin.write('\x1b[6~')
    await waitFor(() => handle!.getScrollTop() > 0)
  } finally {
    app.unmount()
  }
}, 30_000)

test('inline /btw caps the answer body and scrolls with arrow keys', async () => {
  const stdout = makeStdout(100, 30)
  const stdin = makeStdin()
  const store = createStore(getDefaultAppState())
  const btw = await makeBtwElement()
  const element = (
    <AppStoreContext.Provider value={store}>
      <AlternateScreen mouseTracking={true}>{btw}</AlternateScreen>
    </AppStoreContext.Provider>
  )
  const app = renderSync(element, {
    stdout,
    stdin,
    patchConsole: false,
    exitOnCtrlC: false,
  })
  try {
    await settle(250)
    const ink = instances.get(stdout) as unknown as InkLike
    ink.setAltScreenActive(true, true)
    app.rerender(element)
    await waitFor(() => screenLines(ink).some(l => l.includes('para 0')))
    const scrollNode = findScrollNode(ink.rootNode)
    expect(scrollNode).not.toBeNull()
    await waitFor(
      () =>
        (scrollNode!.scrollHeight ?? 0) > (scrollNode!.scrollViewportHeight ?? 0),
    )

    stdin.write('\x1b[B')
    await waitFor(() => (scrollNode!.scrollTop ?? 0) > 0)
  } finally {
    app.unmount()
  }
}, 30_000)

test('loading /btw shows a cancel footer while answering', async () => {
  spyOn(sideQuestion, 'runSideQuestion').mockReturnValue(new Promise(() => {}))
  const stdout = makeStdout(100, 30)
  const stdin = makeStdin()
  const store = createStore(getDefaultAppState())
  let doneOptions: { display?: string } | undefined
  const btw = await call(
    (_result, options) => {
      doneOptions = options
    },
    { messages: [] } as never,
    'question',
  )
  const element = (
    <AppStoreContext.Provider value={store}>
      <AlternateScreen mouseTracking={true}>{btw}</AlternateScreen>
    </AppStoreContext.Provider>
  )
  const app = renderSync(element, {
    stdout,
    stdin,
    patchConsole: false,
    exitOnCtrlC: false,
  })
  try {
    await settle(250)
    const ink = instances.get(stdout) as unknown as InkLike
    ink.setAltScreenActive(true, true)
    app.rerender(element)
    await waitFor(() =>
      screenLines(ink).some(l => l.includes('Esc to cancel')),
    )
    const lines = screenLines(ink)
    expect(lines.some(l => l.includes('Answering...'))).toBe(true)
    const row = lines.findIndex(l => l.includes('Esc to cancel'))
    const col = lines[row]!.indexOf('Esc to cancel')
    expect(ink.dispatchClick(col, row)).toBe(true)
    await waitFor(() => doneOptions !== undefined)
    expect(doneOptions).toEqual({ display: 'skip' })
  } finally {
    app.unmount()
  }
}, 20_000)



test('small terminals can scroll to the last answer line with the footer visible', async () => {
  const stdout = makeStdout(80, 10)
  const stdin = makeStdin()
  const store = createStore(getDefaultAppState())
  const transcriptRef = React.createRef<ScrollBoxHandle>()
  const modalScrollRef = React.createRef<ScrollBoxHandle>()
  const btw = await makeBtwElement()
  const element = (
    <AppStoreContext.Provider value={store}>
      <KeybindingSetup>
        <AlternateScreen mouseTracking={true}>
          <ScrollKeybindingHandler scrollRef={modalScrollRef} isActive={true} />
          <FullscreenLayout
            scrollRef={transcriptRef}
            modalScrollRef={modalScrollRef}
            scrollable={<></>}
            bottom={<></>}
            modal={btw}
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
  try {
    await settle(250)
    const ink = instances.get(stdout) as unknown as InkLike
    ink.setAltScreenActive(true, true)
    app.rerender(element)
    await waitFor(() =>
      screenLines(ink).some(l => l.includes('para 0')),
    )
    await settle(300)
    const handle = modalScrollRef.current!
    expect(handle.getScrollHeight()).toBeGreaterThan(
      handle.getViewportHeight(),
    )
    for (let i = 0; i < 60; i++) {
      stdin.write('\x1b[B')
      await settle(20)
    }
    await settle(300)
    const lines = screenLines(ink)
    expect(lines.some(l => l.includes('para 39'))).toBe(true)
    expect(
      lines.some(l => l.includes('Space/Enter/Esc to dismiss')),
    ).toBe(true)
    expect(handle.getScrollTop()).toBe(
      handle.getScrollHeight() - handle.getViewportHeight(),
    )
  } finally {
    app.unmount()
  }
}, 30_000)
