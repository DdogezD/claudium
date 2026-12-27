import { afterEach, beforeEach, expect, mock, test } from 'bun:test'
import { PassThrough, Writable } from 'node:stream'
import stripAnsi from 'strip-ansi'
import React from 'react'
import { AppStoreContext, getDefaultAppState } from '../state/AppState.js'
import { createStore } from '../state/store.js'
import { getMemoryFiles } from '../utils/claudemd.js'
import { resetSettingsCache } from '../utils/settings/settingsCache.js'
import { renderSync } from '../ink/root.js'
import { DEFAULT_BINDINGS } from '../keybindings/defaultBindings.js'
import { KeybindingProvider } from '../keybindings/KeybindingContext.js'
import { parseBindings } from '../keybindings/parser.js'
import type { KeybindingContextName, ParsedKeystroke } from '../keybindings/types.js'
import type { ContextData } from '../utils/analyzeContext.js'
import { ContextMenuView } from './ContextMenu.js'

;(globalThis as { MACRO?: unknown }).MACRO ??= {
  VERSION: '0.0.0-test',
  BUILD_TIME: 'test',
  PACKAGE_URL: 'test',
}

beforeEach(async () => {
  process.env.CLAUDE_CODE_NO_FLICKER = '1'
  process.env.USER_TYPE = 'external'
  process.env.NODE_ENV = 'test'
  resetSettingsCache()
  await getMemoryFiles()
})

function makeStdout(onChunk: (chunk: string) => void): NodeJS.WriteStream {
  const stdout = new Writable({
    write(chunk, _encoding, done) {
      onChunk(chunk.toString())
      done()
    },
  }) as NodeJS.WriteStream
  stdout.columns = 100
  stdout.rows = 30
  stdout.isTTY = false
  return stdout
}

function makeStdin(): NodeJS.ReadStream {
  const stdin = new PassThrough() as unknown as NodeJS.ReadStream
  const tty = stdin as unknown as {
    isTTY?: boolean
    isRaw?: boolean
    setRawMode?: (raw: boolean) => void
    ref?: () => void
    unref?: () => void
  }
  tty.isTTY = true
  tty.isRaw = false
  tty.setRawMode = (raw: boolean) => {
    tty.isRaw = raw
  }
  tty.ref = () => {}
  tty.unref = () => {}
  return stdin
}

let cleanupFns: Array<() => void> = []

afterEach(() => {
  for (const fn of cleanupFns.splice(0)) fn()
})

const sampleData: ContextData = {
  categories: [
    {
      name: 'System prompt',
      tokens: 5000,
      color: 'promptBorder',
    },
    {
      name: 'Messages',
      tokens: 12000,
      color: 'claude',
    },
    {
      name: 'Free space',
      tokens: 180000,
      color: 'promptBorder',
    },
  ],
  totalTokens: 17000,
  maxTokens: 200000,
  rawMaxTokens: 200000,
  percentage: 8,
  gridRows: [
    [
      {
        color: 'claude',
        isFilled: true,
        categoryName: 'Messages',
        tokens: 12000,
        percentage: 6,
        squareFullness: 1,
      },
    ],
  ],
  model: 'claude-sonnet-4-5',
  memoryFiles: [],
  mcpTools: [],
  agents: [],
  isAutoCompactEnabled: true,
  apiUsage: null,
}

function mountContextMenu(
  resultPromise: Promise<{ ok: true; data: ContextData } | { ok: false; message: string }>,
  onDone = mock(() => {}),
) {
  const store = createStore(getDefaultAppState())
  const bindings = parseBindings(DEFAULT_BINDINGS)
  const stdin = makeStdin()
  let latest = ''
  let buffer = ''
  const stdout = makeStdout(chunk => {
    buffer += chunk
  })
  const app = renderSync(
    <AppStoreContext.Provider value={store}>
      <KeybindingProvider
        bindings={bindings}
        pendingChordRef={{ current: null as ParsedKeystroke[] | null }}
        pendingChord={null}
        setPendingChord={() => {}}
        activeContexts={new Set<KeybindingContextName>()}
        registerActiveContext={() => {}}
        unregisterActiveContext={() => {}}
        handlerRegistryRef={{ current: new Map() }}
      >
        <ContextMenuView resultPromise={resultPromise} onDone={onDone} />
      </KeybindingProvider>
    </AppStoreContext.Provider>,
    {
      stdout,
      stdin,
      patchConsole: false,
      exitOnCtrlC: false,
      onFrame() {
        latest = stripAnsi(buffer)
        buffer = ''
      },
    },
  )
  cleanupFns.push(() => app.unmount())
  return {
    get output(): string {
      return latest
    },
    send(input: string): void {
      stdin.write(input)
    },
    onDone,
  }
}

async function waitFor(
  predicate: () => boolean,
  timeoutMs = 1500,
): Promise<void> {
  const start = Date.now()
  while (!predicate()) {
    if (Date.now() - start > timeoutMs) {
      throw new Error('Timed out waiting for render')
    }
    await new Promise(resolve => setTimeout(resolve, 10))
  }
}

test('shows a loading state until the context report resolves', async () => {
  const deferred = Promise.withResolvers<{ ok: true; data: ContextData }>()
  const menu = mountContextMenu(deferred.promise)

  await waitFor(() => menu.output.includes('Analyzing context'))
  expect(menu.output).not.toContain('System prompt')

  deferred.resolve({ ok: true, data: sampleData })
  await waitFor(() => menu.output.includes('System prompt'))
  expect(menu.output).toContain('claude-sonnet-4-5')
  expect(menu.output).not.toContain('Analyzing context')
})

test('shows the error message when the analysis fails', async () => {
  const menu = mountContextMenu(
    Promise.resolve({ ok: false, message: 'token counting failed' }),
  )

  await waitFor(() => menu.output.includes('Failed to analyze context'))
  expect(menu.output).toContain('token counting failed')
})

test('escape dismisses the menu without printing to the transcript', async () => {
  const menu = mountContextMenu(Promise.resolve({ ok: true, data: sampleData }))
  await waitFor(() => menu.output.includes('System prompt'))

  menu.send('\x1b')
  await waitFor(() => menu.onDone.mock.calls.length > 0)
  expect(menu.onDone).toHaveBeenCalledWith(undefined, { display: 'skip' })
})
