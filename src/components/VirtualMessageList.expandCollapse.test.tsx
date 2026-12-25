import { afterEach, beforeEach, expect, test } from 'bun:test'
import { PassThrough, Writable } from 'node:stream'
import React from 'react'
import { renderSync } from '../ink/root.js'
import instances from '../ink/instances.js'
import type { ScrollBoxHandle } from '../ink/components/ScrollBox.js'
import { AlternateScreen } from '../ink/components/AlternateScreen.js'
import { AppStoreContext, getDefaultAppState } from '../state/AppState.js'
import { createStore } from '../state/store.js'
import { getMemoryFiles } from '../utils/claudemd.js'
import { resetSettingsCache } from '../utils/settings/settingsCache.js'
import {
  createAssistantMessage,
  createUserMessage,
} from '../utils/messages.js'
import { AdvisorTool } from '../tools/AdvisorTool/AdvisorTool.js'
import type { Output as AdvisorOutput } from '../tools/AdvisorTool/schemas.js'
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

function makeStdout(cols = 90, rows = 24): NodeJS.WriteStream {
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

const BIG_LINES = Array.from(
  { length: 300 },
  (_, i) => `Line ${i + 1} of advice`,
).join('\n')

const advisorOutput: AdvisorOutput = {
  advice: BIG_LINES,
  contextMessagesAvailable: 5,
  conversationsRead: 0,
  filesRead: 2,
  toolsCalled: 1,
  tokens: 1234,
  durationMs: 2000,
  webSearched: false,
  blocks: [{ type: 'text', text: BIG_LINES }],
  interrupted: false,
  terminationReason: 'completed',
  model: 'advisor-test-model',
}

function buildMessages(): Message[] {
  const msgs: Message[] = []
  for (let i = 0; i < 80; i++) {
    msgs.push(createUserMessage({ content: `PROMPT-${i}` }))
    msgs.push(
      createAssistantMessage({
        content: `reply-${i}-one\nreply-${i}-two\nreply-${i}-three`,
      }),
    )
    if (i === 30) {
      msgs.push(createUserMessage({ content: 'advise me' }))
      msgs.push(
        createAssistantMessage({
          content: [
            {
              type: 'tool_use',
              id: 'advisor-tu-1',
              name: 'Advisor',
              input: { question: 'How?' },
            } as never,
          ],
        }),
      )
      msgs.push(
        createUserMessage({
          content: [
            {
              type: 'tool_result',
              tool_use_id: 'advisor-tu-1',
              content: 'advice content',
            },
          ],
          toolUseResult: advisorOutput,
        }),
      )
    }
  }
  return msgs
}

// Collapsing a tall tool result shrinks the transcript far more than the
// virtual-scroll overscan. The mount range used to be computed from the
// pre-collapse heights, leaving the viewport on unmounted spacer rows — the
// screen turned solid blank until a wheel event forced a re-render.
test('collapsing a tall tool result leaves the viewport painted', async () => {
  const stdout = makeStdout()
  const stdin = makeStdin()
  const store = createStore(getDefaultAppState())
  const scrollRef = React.createRef<ScrollBoxHandle>()
  const element = (
    <AppStoreContext.Provider value={store}>
      <AlternateScreen mouseTracking={true}>
        <FullscreenLayout
          scrollRef={scrollRef}
          scrollable={
            <Messages
              messages={buildMessages()}
              tools={[AdvisorTool]}
              commands={[]}
              verbose={false}
              toolJSX={null}
              toolUseConfirmQueue={[]}
              inProgressToolUseIDs={new Set()}
              isMessageSelectorVisible={false}
              conversationId="expand-collapse"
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
    stdin,
    patchConsole: false,
    exitOnCtrlC: false,
  })
  const ink = instances.get(stdout) as unknown as InkLike
  try {
    await settle(250)
    ink.setAltScreenActive(true, true)
    app.rerender(element)
    await settle(250)
    const s = scrollRef.current!

    // Find and expand the Advisor tool result.
    let row = -1
    for (let t = 0; t <= s.getScrollHeight(); t += 25) {
      s.scrollTo(t)
      await settle(150)
      row = screenLines(ink).findIndex(l => l.includes('Line 1 of advice'))
      if (row >= 0) break
    }
    expect(row).toBeGreaterThanOrEqual(0)
    expect(ink.dispatchClick(3, row)).toBe(true)
    await settle(400)
    expect(s.getScrollHeight()).toBeGreaterThan(600)

    // Scroll so the viewport sits inside the expanded advice block.
    s.scrollTo(s.getScrollTop() + 100)
    await settle(400)
    const expandedLines = screenLines(ink)
    const clickRow = expandedLines.findIndex(l => /Line \d+ of advice/.test(l))
    expect(clickRow).toBeGreaterThanOrEqual(0)

    // Collapse it. The very next painted frame must show transcript rows —
    // no wheel event is sent to rescue the screen.
    expect(ink.dispatchClick(3, clickRow)).toBe(true)
    await settle(700)
    const collapsedLines = screenLines(ink)
    expect(collapsedLines.some(l => /reply-\d+-one/.test(l))).toBe(true)
    const contentRows = collapsedLines.filter(l => /reply-\d+-one/.test(l))
    expect(contentRows.length).toBeGreaterThan(2)
  } finally {
    app.unmount()
  }
}, 30_000)
