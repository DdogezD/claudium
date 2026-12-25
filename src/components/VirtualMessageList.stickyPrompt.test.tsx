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

async function settle(ms = 200): Promise<void> {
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
  dispatchClick(col: number, row: number): boolean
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
  const element = (
    <AppStoreContext.Provider value={store}>
      <AlternateScreen mouseTracking={false}>
        <FullscreenLayout
          scrollRef={scrollRef}
          scrollable={
            <Messages
              messages={messages}
              tools={[]}
              commands={[]}
              verbose={false}
              toolJSX={null}
              toolUseConfirmQueue={[]}
              inProgressToolUseIDs={new Set()}
              isMessageSelectorVisible={false}
              conversationId="sticky-prompt-test"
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
  const app = renderSync(element, {
    stdout,
    patchConsole: false,
    exitOnCtrlC: false,
  })
  return {
    app,
    ink: instances.get(stdout) as unknown as InkLike,
    scrollRef,
  }
}

test('sticky prompt header tracks the visible prompt after a cold-start burst scroll', async () => {
  const view = mountFullscreen(promptPairs(400))
  try {
    await settle(400)
    view.ink.setAltScreenActive(true, false)
    await settle(100)
    const s = view.scrollRef.current!
    // A burst of PageUp-like jumps with no settle between them is the cold
    // start case: items mount in a batch and have no Yoga layout during the
    // render that introduces them.
    for (let k = 0; k < 40; k++) {
      s.scrollTo(Math.max(0, s.getScrollTop() - 11))
    }
    await settle(300)
    for (let k = 0; k < 40; k++) {
      s.scrollTo(Math.max(0, s.getScrollTop() - 11))
    }
    await settle(500)

    const lines = screenLines(view.ink)
    // Row 0 is the sticky header; row 1 is the first scrollable content.
    const headerPrompt = lines[0].match(/PROMPT-(\d+)/)?.[0]
    const contentReply = lines[1].match(/reply-(\d+)-line-/)?.[1]
    expect(contentReply).toBeDefined()
    expect(headerPrompt).toBe(`PROMPT-${contentReply}`)

    // Clicking the header must land on that very prompt's row 0.
    expect(view.ink.dispatchClick(2, 0)).toBe(true)
    await settle(800)
    const after = screenLines(view.ink)
    expect(after[0].match(/PROMPT-(\d+)/)?.[0]).toBe(headerPrompt)
    expect(after[2]).toContain(`● reply-${contentReply}-line-0`)
  } finally {
    view.app.unmount()
  }
})

test('sticky prompt click resolves after a long settled scroll', async () => {
  const view = mountFullscreen(promptPairs(120, 8))
  try {
    await settle(400)
    view.ink.setAltScreenActive(true, false)
    await settle(100)
    const s = view.scrollRef.current!
    for (let k = 0; k < 8; k++) {
      s.scrollTo(Math.max(0, s.getScrollTop() - 9))
      await settle(40)
    }
    await settle(400)
    const lines = screenLines(view.ink)
    const headerPrompt = lines[0].match(/PROMPT-(\d+)/)?.[0]
    expect(headerPrompt).toBeDefined()
    expect(view.ink.dispatchClick(2, 0)).toBe(true)
    await settle(600)
    expect(screenLines(view.ink)[0].match(/PROMPT-(\d+)/)?.[0]).toBe(headerPrompt)
  } finally {
    view.app.unmount()
  }
})

test('header matches the visible prompt when tall replies exceed the estimate', async () => {
  // Cold start: unmeasured items use a 3-row estimate while real replies are
  // ~150 rows. A burst scroll produces a mounted range whose bottom edge
  // crosses the viewport top. The old firstVisible loop started at `start`
  // and broke without advancing, so the header pointed several prompts too
  // early and clicks landed on the wrong message.
  const view = mountFullscreen(promptPairs(120, 150))
  try {
    await settle(400)
    view.ink.setAltScreenActive(true, false)
    await settle(100)
    const s = view.scrollRef.current!
    for (let k = 0; k < 150; k++) {
      s.scrollTo(Math.max(0, s.getScrollTop() - 9))
    }
    await settle(600)

    const lines = screenLines(view.ink)
    const headerPrompt = lines[0].match(/PROMPT-(\d+)/)?.[0]
    const contentReply = lines[1].match(/reply-(\d+)-line-/)?.[1]
    expect(contentReply).toBeDefined()
    expect(headerPrompt).toBe(`PROMPT-${contentReply}`)

    expect(view.ink.dispatchClick(2, 0)).toBe(true)
    await settle(1000)
    const after = screenLines(view.ink)
    expect(after[0].match(/PROMPT-(\d+)/)?.[0]).toBe(headerPrompt)
    expect(after[2]).toContain(`● reply-${contentReply}-line-0`)
  } finally {
    view.app.unmount()
  }
})

test('anchored jump lands on the prompt even when its clamp is stale', async () => {
  // Cold-start multi-round repro: the header points at a prompt that has
  // scrolled out of the mounted range (in topSpacer). Clicking it goes
  // through scrollToIndex → correction → scrollToElement (scrollAnchor).
  // The anchor writes the exact post-layout top, but the renderer's
  // virtual-scroll clamp still carries the PREVIOUS mount range's bounds —
  // it yanked scrollTop back to the old range's edge, so the jump landed
  // mid-reply instead of on the prompt.
  const view = mountFullscreen(promptPairs(400, 80))
  try {
    await settle(400)
    view.ink.setAltScreenActive(true, false)
    await settle(100)
    const s = view.scrollRef.current!
    const bad: string[] = []
    for (let round = 0; round < 6; round++) {
      for (let k = 0; k < 40; k++) {
        s.scrollTo(Math.max(0, s.getScrollTop() - 20))
      }
      await settle(250)
      const lines = screenLines(view.ink)
      const headerPrompt = lines[0].match(/PROMPT-(\d+)/)?.[0]
      if (!headerPrompt) continue
      view.ink.dispatchClick(2, 0)
      await settle(700)
      const after = screenLines(view.ink)
      const landed = after[0].match(/PROMPT-(\d+)/)?.[0]
      if (landed !== headerPrompt) {
        bad.push(
          `round ${round}: header=${headerPrompt} landed=${landed ?? after[0].slice(0, 30)}`,
        )
      }
    }
    expect(bad).toEqual([])
  } finally {
    view.app.unmount()
  }
}, 20_000)
