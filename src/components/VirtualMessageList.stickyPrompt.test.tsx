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
