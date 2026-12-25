import { afterEach, beforeEach, expect, test } from 'bun:test'
import React from 'react'
import { Writable } from 'node:stream'
import { renderSync } from '../ink/root.js'
import instances from '../ink/instances.js'
import { AlternateScreen } from '../ink/components/AlternateScreen.js'
import type { ScrollBoxHandle } from '../ink/components/ScrollBox.js'
import { AppStoreContext, getDefaultAppState } from '../state/AppState.js'
import { createStore } from '../state/store.js'
import { createAssistantMessage, createUserMessage } from '../utils/messages.js'
import { getMemoryFiles } from '../utils/claudemd.js'
import { resetSettingsCache } from '../utils/settings/settingsCache.js'
import { FullscreenLayout } from './FullscreenLayout.js'
import { Messages } from './Messages.js'
import type { Message } from '../types/message.js'

;(globalThis as { MACRO?: unknown }).MACRO ??= {
  VERSION: '0.0.0-test',
  BUILD_TIME: 'test',
  PACKAGE_URL: 'test',
}

let saved: Map<string, string | undefined>

beforeEach(async () => {
  saved = new Map()
  for (const key of ['CLAUDE_CODE_NO_FLICKER', 'USER_TYPE', 'NODE_ENV']) {
    saved.set(key, process.env[key])
  }
  process.env.CLAUDE_CODE_NO_FLICKER = '1'
  process.env.USER_TYPE = 'external'
  process.env.NODE_ENV = 'test'
  resetSettingsCache()
  await getMemoryFiles()
})

afterEach(() => {
  for (const [key, value] of saved) {
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
})

async function settle(ms = 150): Promise<void> {
  await new Promise(resolve => setTimeout(resolve, ms))
}

type InkLike = {
  frontFrame: {
    screen: {
      width: number
      height: number
      cells: Int32Array
      charPool: { get(id: number): string }
    }
  }
  setAltScreenActive(active: boolean, mouseTracking?: boolean): void
}

function screenLines(ink: InkLike): string[] {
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

function promptPairs(count: number, replyLines = 12): Message[] {
  const msgs: Message[] = []
  for (let i = 0; i < count; i++) {
    msgs.push(createUserMessage({ content: `PROMPT-${i}` }))
    msgs.push(
      createAssistantMessage({
        content: Array.from(
          { length: replyLines },
          (_, j) => `reply-${i}-line-${j}`,
        ).join('\n'),
      }),
    )
  }
  return msgs
}

function mountFullscreen(messages: Message[]) {
  const stdout = Object.assign(
    new Writable({
      write(_chunk, _encoding, done) {
        done()
      },
    }),
    { columns: 80, rows: 24, isTTY: true },
  ) as unknown as NodeJS.WriteStream
  const store = createStore(getDefaultAppState())
  const scrollRef = React.createRef<ScrollBoxHandle>()
  const make = (msgs: Message[]) => (
    <AppStoreContext.Provider value={store}>
      <AlternateScreen mouseTracking={false}>
        <FullscreenLayout
          scrollRef={scrollRef}
          scrollable={
            <Messages
              messages={msgs}
              tools={[]}
              commands={[]}
              verbose={false}
              toolJSX={null}
              toolUseConfirmQueue={[]}
              inProgressToolUseIDs={new Set()}
              isMessageSelectorVisible={false}
              conversationId="scroll-anchor-test"
              screen="prompt"
              streamingToolUses={[]}
              isLoading={false}
              scrollRef={scrollRef}
              trackStickyPrompt={true}
            />
          }
          bottom={<></>}
        />
      </AlternateScreen>
    </AppStoreContext.Provider>
  )
  const app = renderSync(make(messages), {
    stdout,
    patchConsole: false,
    exitOnCtrlC: false,
  })
  return {
    app,
    rerender: (msgs: Message[]) => app.rerender(make(msgs)),
    ink: instances.get(stdout) as unknown as InkLike,
    scrollRef,
  }
}

function findRow(ink: InkLike, needle: string): number {
  const lines = screenLines(ink)
  for (let y = 0; y < lines.length; y++) {
    if (lines[y]!.includes(needle)) return y
  }
  return -1
}

// Scrolls up in small steps through a region whose item heights are still
// estimated (DEFAULT_ESTIMATE=3 vs real ~13 rows). Before scroll anchoring,
// each batch of freshly measured rows pushed everything below down: the
// screen content jumped down by ~50 rows on a 4-row scroll step (user report:
// "while scrolling up through history, message changes still pull my view
// down"). With anchoring, the visible anchor row must move on screen by
// exactly the scroll delta on every step.
test('scrolling up keeps the visible row anchored while heights are measured', async () => {
  const base = promptPairs(120, 12)
  const view = mountFullscreen(base)
  try {
    await settle(400)
    view.ink.setAltScreenActive(true, false)
    view.rerender(base)
    await settle(200)
    const s = view.scrollRef.current!
    await settle(300)

    const bad: string[] = []
    const delta = 4
    for (let step = 0; step < 30; step++) {
      const lines = screenLines(view.ink)
      const anchorRow = lines.findIndex(l => /reply-\d+-line-\d+/.test(l))
      const anchor = lines[anchorRow]!.trim()
      const st0 = s.getScrollTop()
      s.scrollTo(Math.max(0, st0 - delta))
      await settle(250)
      const row1 = findRow(view.ink, anchor)
      const moved = row1 - anchorRow
      if (row1 === -1 || moved !== delta) {
        bad.push(
          `step ${step}: top ${st0}->${s.getScrollTop()} anchor="${anchor}" row ${anchorRow}->${row1} moved=${moved}`,
        )
      }
    }
    expect(bad).toEqual([])
  } finally {
    view.app.unmount()
  }
}, 20_000)

// Same anchoring guarantee while new assistant messages keep arriving (the
// streaming/append path the user hit: "new/existing message changes still
// pull my view down").
test('scrolling up stays anchored while new messages arrive', async () => {
  const base = promptPairs(120, 12)
  const view = mountFullscreen(base)
  try {
    await settle(400)
    view.ink.setAltScreenActive(true, false)
    view.rerender(base)
    await settle(200)
    const s = view.scrollRef.current!
    await settle(300)

    const bad: string[] = []
    let msgs = base
    const delta = 6
    for (let step = 0; step < 18; step++) {
      if (step % 3 === 0) {
        msgs = [
          ...msgs,
          createAssistantMessage({
            content: `stream-${step}-a\nstream-${step}-b`,
          }),
        ]
        view.rerender(msgs)
        await settle(150)
      }
      const lines = screenLines(view.ink)
      const anchorRow = lines.findIndex(l => /reply-\d+-line-\d+/.test(l))
      const anchor = lines[anchorRow]!.trim()
      const st0 = s.getScrollTop()
      s.scrollTo(Math.max(0, st0 - delta))
      await settle(250)
      const row1 = findRow(view.ink, anchor)
      const moved = row1 - anchorRow
      if (row1 === -1 || moved !== delta) {
        bad.push(
          `step ${step}: top ${st0}->${s.getScrollTop()} anchor="${anchor}" row ${anchorRow}->${row1} moved=${moved}`,
        )
      }
    }
    expect(bad).toEqual([])
  } finally {
    view.app.unmount()
  }
}, 20_000)
