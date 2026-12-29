import { afterEach, beforeEach, expect, test } from 'bun:test'
import { PassThrough, Writable } from 'node:stream'
import React from 'react'
import instances from '../ink/instances.js'
import { renderSync } from '../ink/root.js'
import ScrollBox, { type ScrollBoxHandle } from '../ink/components/ScrollBox.js'
import { AlternateScreen } from '../ink/components/AlternateScreen.js'
import { Box, Text } from '../ink.js'
import { KeybindingProvider } from '../keybindings/KeybindingContext.js'
import { DEFAULT_BINDINGS } from '../keybindings/defaultBindings.js'
import { parseBindings } from '../keybindings/parser.js'
import type {
  KeybindingContextName,
  ParsedKeystroke,
} from '../keybindings/types.js'
import { createTaskStateBase } from '../Task.js'
import { AppStoreContext, getDefaultAppState } from '../state/AppState.js'
import { createStore } from '../state/store.js'
import { getEmptyToolPermissionContext } from '../Tool.js'
import { Cursor } from '../utils/Cursor.js'
import { resetSettingsCache } from '../utils/settings/settingsCache.js'
import { FullscreenLayout, isPillVisible } from './FullscreenLayout.js'
import PromptInput from './PromptInput/PromptInput.js'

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
})

afterEach(() => {
  for (const [key, value] of saved) {
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
})

function makeStdout(columns = 100, rows = 40): NodeJS.WriteStream {
  return Object.assign(
    new Writable({
      write(_chunk, _encoding, done) {
        done()
      },
    }),
    { columns, rows, isTTY: true },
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

async function settle(ms = 120): Promise<void> {
  await new Promise(resolve => setTimeout(resolve, ms))
}

function findScrollNode(
  node: import('../ink/dom.js').DOMElement,
): import('../ink/dom.js').DOMElement | null {
  if (node.style?.overflowY === 'scroll') return node
  for (const child of node.childNodes) {
    if (child.nodeName === '#text') continue
    const found = findScrollNode(child as import('../ink/dom.js').DOMElement)
    if (found) return found
  }
  return null
}

function makeMockHandle(opts: {
  sticky: boolean
  scrollTop: number
  pendingDelta?: number
  viewportHeight: number
  scrollHeight: number
}): ScrollBoxHandle {
  return {
    getScrollTop: () => opts.scrollTop,
    getPendingDelta: () => opts.pendingDelta ?? 0,
    getViewportHeight: () => opts.viewportHeight,
    getScrollHeight: () => opts.scrollHeight,
    isSticky: () => opts.sticky,
  } as unknown as ScrollBoxHandle
}

test('isPillVisible stays true during streaming growth and slight downward moves while scrolled away', () => {
  // Content height at first scroll-away snapshot is 500; user scrolled to 100.
  const dividerYRef = { current: 500 as number | null }
  const scrollTopRef = { scrollTop: 100 }
  const handle = makeMockHandle({
    sticky: false,
    scrollTop: 100,
    viewportHeight: 30,
    scrollHeight: 500,
  })
  const mutableHandle = handle as unknown as {
    getScrollTop: () => number
    getScrollHeight: () => number
  }
  mutableHandle.getScrollTop = () => scrollTopRef.scrollTop
  let scrollHeight = 500
  mutableHandle.getScrollHeight = () => scrollHeight
  const scrollRef = { current: handle }

  expect(isPillVisible(scrollRef, dividerYRef)).toBe(true)

  // Model streams new messages below: scrollHeight grows by 500 rows.
  scrollHeight = 1000
  expect(isPillVisible(scrollRef, dividerYRef)).toBe(true)

  // User scrolls slightly downward toward bottom, still not at live bottom.
  scrollTopRef.scrollTop = 900
  expect(isPillVisible(scrollRef, dividerYRef)).toBe(true)

  // Viewport reaches the bottom of live content → pill hides.
  scrollTopRef.scrollTop = 970
  expect(isPillVisible(scrollRef, dividerYRef)).toBe(false)

  // Scrolled up again → visible again.
  scrollTopRef.scrollTop = 200
  expect(isPillVisible(scrollRef, dividerYRef)).toBe(true)

  // Sticky restored (renderer follow / scrollToBottom) → hides immediately.
  const stickyHandle = makeMockHandle({
    sticky: true,
    scrollTop: 200,
    viewportHeight: 30,
    scrollHeight: 1000,
  })
  expect(isPillVisible({ current: stickyHandle }, dividerYRef)).toBe(false)

  // No scroll-away session → hidden even when not sticky.
  expect(isPillVisible(scrollRef, { current: null })).toBe(false)
})

test('render-phase sticky restoration notifies ScrollBox subscribers asynchronously', async () => {
  const stdout = makeStdout(40, 20)
  const scrollRef = React.createRef<ScrollBoxHandle>()

  function App({ extraRows }: { extraRows: number }) {
    return (
      <ScrollBox ref={scrollRef} height={5} width={30} stickyScroll>
        <Box flexDirection="column">
          {Array.from({ length: 20 + extraRows }, (_, i) => (
            <Text key={i}>line {i}</Text>
          ))}
        </Box>
      </ScrollBox>
    )
  }

  const app = renderSync(<App extraRows={0} />, {
    stdout,
    patchConsole: false,
    exitOnCtrlC: false,
  })
  try {
    await settle(150)
    expect(scrollRef.current).not.toBeNull()
    let notified = 0
    const unsub = scrollRef.current!.subscribe(() => {
      notified++
    })

    // Set stickyScroll=false while positioned at maxScroll without scheduling
    // a render (as an interrupted wheel batch can leave state), then trigger
    // a render by growing content — render-phase follow restores stickyScroll.
    const ink = instances.get(stdout) as unknown as { rootNode: Parameters<typeof findScrollNode>[0] }
    const scrollNode = findScrollNode(ink.rootNode)!
    expect(scrollNode).not.toBeNull()
    scrollNode.stickyScroll = false
    expect(scrollRef.current!.isSticky()).toBe(false)

    notified = 0
    app.rerender(<App extraRows={5} />)
    // Must not have fired synchronously mid-render.
    expect(notified).toBe(0)
    await settle(150)
    expect(scrollRef.current!.isSticky()).toBe(true)
    expect(notified).toBeGreaterThan(0)
    unsub()
  } finally {
    app.unmount()
  }
})

function makeAgentTask(id: string) {
  return {
    ...createTaskStateBase(id, 'local_agent', `agent ${id}`),
    type: 'local_agent',
    status: 'running',
    agentId: id,
    agentType: 'general-purpose',
    prompt: 'do work',
    retrieved: false,
    lastReportedToolCount: 0,
    lastReportedTokenCount: 0,
    isBackgrounded: true,
    pendingMessages: [],
    retain: false,
    diskLoaded: false,
  } as never
}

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

test('arrow keys move caret through wrapped draft lines with tasks pill present instead of selecting footer or opening TasksDialog', async () => {
  const stdout = makeStdout(80, 30)
  const stdin = makeStdin()
  const store = createStore(getDefaultAppState())
  store.setState(prev => ({
    ...prev,
    settings: { ...prev.settings, statusLine: undefined },
    tasks: {
      'agent-1': makeAgentTask('agent-1'),
      'agent-2': makeAgentTask('agent-2'),
    } as never,
  }))
  const dialogs: boolean[] = []
  // Long unbroken paragraph wrapping into ~6 visual lines at 80 columns.
  const initialText = 'word '.repeat(90).trim()
  let currentInput = initialText
  let currentOffset = 10 // inside the first wrapped line, past offset 0
  const scrollRef = React.createRef<ScrollBoxHandle>()
  const handlerRegistryRef = {
    current: new Map<
      string,
      Set<{
        action: string
        context: KeybindingContextName
        handler: () => void
      }>
    >(),
  }

  const buildElement = () => (
    <AppStoreContext.Provider value={store}>
      <KeybindingProvider
        bindings={parseBindings(DEFAULT_BINDINGS)}
        pendingChordRef={{ current: null } as { current: ParsedKeystroke[] | null }}
        pendingChord={null}
        setPendingChord={() => {}}
        activeContexts={new Set<KeybindingContextName>()}
        registerActiveContext={() => {}}
        unregisterActiveContext={() => {}}
        handlerRegistryRef={handlerRegistryRef}
      >
        <AlternateScreen mouseTracking={true}>
          <FullscreenLayout
            scrollRef={scrollRef}
            scrollable={<></>}
            bottom={
              <PromptInput
                debug={false}
                ideSelection={undefined}
                toolPermissionContext={getEmptyToolPermissionContext()}
                setToolPermissionContext={() => {}}
                apiKeyStatus="valid"
                commands={[]}
                agents={[]}
                isLoading={false}
                verbose={false}
                messages={[]}
                input={currentInput}
                onInputChange={next => {
                  currentInput = next
                }}
                mode="prompt"
                onModeChange={() => {}}
                stashedPrompt={undefined}
                setStashedPrompt={() => {}}
                onShowMessageSelector={() => {}}
                mcpClients={[]}
                pastedContents={{}}
                setPastedContents={() => {}}
                vimMode="INSERT"
                setVimMode={() => {}}
                showTasksDialog={false}
                setShowTasksDialog={v => {
                  if (v === true) dialogs.push(true)
                }}
                onExit={() => {}}
                onSubmit={async () => {}}
                isSearchingHistory={false}
                setIsSearchingHistory={() => {}}
                helpOpen={false}
                setHelpOpen={() => {}}
              />
            }
          />
        </AlternateScreen>
      </KeybindingProvider>
    </AppStoreContext.Provider>
  )

  const app = renderSync(buildElement(), {
    stdout,
    stdin,
    patchConsole: false,
    exitOnCtrlC: false,
  })
  try {
    await settle(200)
    const ink = instances.get(stdout) as unknown as InkLike
    ink.setAltScreenActive(true, true)
    app.rerender(buildElement())
    await settle(150)

    // Cursor starts at end of input (last wrapped line). Press ↑ once to move
    // up one wrapped visual line, then type a marker to observe the caret pos.
    stdin.write('\x1b[A')
    await settle(150)
    expect(store.getState().footerSelection).toBe(null)
    stdin.write('Z')
    await settle(150)

    const markerIdx = currentInput.indexOf('Z')
    expect(markerIdx).toBeGreaterThan(0)
    // Must have moved up at least one wrapped line (~77 cols) from the end.
    expect(initialText.length - markerIdx).toBeGreaterThan(30)
    const lineOfMarker = Cursor.fromText(currentInput, 77, markerIdx).getPosition().line
    const totalLines = Cursor.fromText(currentInput, 77, 0).measuredText.getWrappedText().length
    expect(lineOfMarker).toBeLessThan(totalLines - 1)

    // ↓ moves caret back down toward the last wrapped line rather than
    // selecting the footer pill or opening TasksDialog.
    stdin.write('\x1b[B')
    await settle(150)
    expect(store.getState().footerSelection).toBe(null)
    stdin.write('Y')
    await settle(150)
    const markerY = currentInput.indexOf('Y')
    expect(markerY).toBeGreaterThan(markerIdx)
    expect(dialogs).toEqual([])
  } finally {
    app.unmount()
  }
}, 20_000)
