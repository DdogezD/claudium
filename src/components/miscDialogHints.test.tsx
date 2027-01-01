import { afterEach, beforeEach, expect, mock, test } from 'bun:test'
import { PassThrough, Writable } from 'node:stream'
import React from 'react'
import { renderSync } from '../ink/root.js'
import instances from '../ink/instances.js'
import type { ScrollBoxHandle } from '../ink/components/ScrollBox.js'
import { AlternateScreen } from '../ink/components/AlternateScreen.js'
import {
  AppStoreContext,
  getDefaultAppState,
  type AppState,
} from '../state/AppState.js'
import { createStore, type Store } from '../state/store.js'
import { getMemoryFiles } from '../utils/claudemd.js'
import { resetSettingsCache } from '../utils/settings/settingsCache.js'
import { FullscreenLayout } from './FullscreenLayout.js'
import { KeybindingProvider } from '../keybindings/KeybindingContext.js'
import { DEFAULT_BINDINGS } from '../keybindings/defaultBindings.js'
import { parseBindings } from '../keybindings/parser.js'
import type {
  KeybindingContextName,
  ParsedKeystroke,
} from '../keybindings/types.js'
import type { HookEvent } from '../entrypoints/agentSdkTypes.js'
import type { HookEventMetadata } from '../utils/hooks/hooksConfigManager.js'
import type { AgentDefinition } from '../tools/AgentTool/loadAgentsDir.js'
import { PluginHintMenu } from './ClaudeCodeHint/PluginHintMenu.js'
import { LspRecommendationMenu } from './LspRecommendation/LspRecommendationMenu.js'
import { SelectEventMode } from './hooks/SelectEventMode.js'
import { AgentsMenu } from './agents/AgentsMenu.js'

;(globalThis as { MACRO?: unknown }).MACRO ??= {
  VERSION: '0.0.0-test',
  BUILD_TIME: 'test',
  PACKAGE_URL: 'test',
}

const ENV_KEYS = ['CLAUDE_CODE_NO_FLICKER', 'USER_TYPE', 'NODE_ENV'] as const
const savedEnv = new Map<string, string | undefined>()

beforeEach(async () => {
  for (const key of ENV_KEYS) {
    if (!savedEnv.has(key)) savedEnv.set(key, process.env[key])
  }
  process.env.CLAUDE_CODE_NO_FLICKER = '1'
  process.env.USER_TYPE = 'external'
  process.env.NODE_ENV = 'test'
  resetSettingsCache()
  await getMemoryFiles()
})

afterEach(() => {
  mock.restore()
  for (const [key, value] of savedEnv) {
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
  savedEnv.clear()
})

function makeStdout(cols: number, rows: number): NodeJS.WriteStream {
  return Object.assign(
    new Writable({ write(_c: unknown, _e: unknown, done: () => void) { done() } }),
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

type TestStore = Store<AppState>

function mountDialog(
  initialNode: React.ReactNode,
  options?: {
    columns?: number
    rows?: number
    setupStore?: (store: TestStore) => void
  },
) {
  const store = createStore(getDefaultAppState())
  options?.setupStore?.(store)
  const stdout = makeStdout(options?.columns ?? 120, options?.rows ?? 40)
  const stdin = makeStdin()
  const scrollRef = React.createRef<ScrollBoxHandle>()
  const modalScrollRef = React.createRef<ScrollBoxHandle>()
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
  const bindings = parseBindings(DEFAULT_BINDINGS)
  const pendingChordRef: { current: ParsedKeystroke[] | null } = {
    current: null,
  }
  const activeContexts = new Set<KeybindingContextName>()
  const buildElement = (node: React.ReactNode) => (
    <AppStoreContext.Provider value={store}>
      <KeybindingProvider
        bindings={bindings}
        pendingChordRef={pendingChordRef}
        pendingChord={null}
        setPendingChord={() => {}}
        activeContexts={activeContexts}
        registerActiveContext={() => {}}
        unregisterActiveContext={() => {}}
        handlerRegistryRef={handlerRegistryRef}
      >
        <AlternateScreen mouseTracking={true}>
          <FullscreenLayout
            scrollRef={scrollRef}
            modalScrollRef={modalScrollRef}
            scrollable={<></>}
            modal={node}
            bottom={<></>}
          />
        </AlternateScreen>
      </KeybindingProvider>
    </AppStoreContext.Provider>
  )
  const app = renderSync(buildElement(initialNode), {
    stdout,
    stdin,
    patchConsole: false,
    exitOnCtrlC: false,
  })
  const ink = instances.get(stdout) as unknown as InkLike
  return {
    app,
    ink,
    stdin,
    show: async () => {
      await settle(250)
      ink.setAltScreenActive(true, true)
      app.rerender(buildElement(initialNode))
      await settle(250)
    },
  }
}

function clickText(
  view: ReturnType<typeof mountDialog>,
  text: string,
): boolean {
  const lines = screenLines(view.ink)
  const row = lines.findIndex(l => l.includes(text))
  expect(row).toBeGreaterThanOrEqual(0)
  const col = lines[row]!.indexOf(text)
  return view.ink.dispatchClick(col, row)
}

test('PluginHintMenu shows confirm/cancel hints and clickable hints match Enter/Esc', async () => {
  const onResponse = mock(() => {})
  const view = mountDialog(
    <PluginHintMenu
      pluginName="demo-plugin"
      pluginDescription="Demo plugin for tests"
      marketplaceName="demo-marketplace"
      sourceCommand="/demo"
      onResponse={onResponse}
    />,
  )
  try {
    await view.show()
    const lines = screenLines(view.ink)
    expect(lines.some(l => l.includes('Enter to confirm'))).toBe(true)
    expect(lines.some(l => l.includes('←/Esc to cancel'))).toBe(true)
    expect(lines.some(l => l.includes('to close'))).toBe(false)

    expect(clickText(view, '←/Esc to cancel')).toBe(true)
    await settle(150)
    expect(onResponse).toHaveBeenLastCalledWith('no')

    onResponse.mockClear()
    expect(clickText(view, 'Enter to confirm')).toBe(true)
    await settle(150)
    expect(onResponse).toHaveBeenLastCalledWith('yes')

    onResponse.mockClear()
    view.stdin.write('\x1b[B')
    await settle(150)
    expect(clickText(view, 'Enter to confirm')).toBe(true)
    await settle(150)
    expect(onResponse).toHaveBeenLastCalledWith('no')
  } finally {
    view.app.unmount()
  }
}, 20_000)

test('LspRecommendationMenu shows confirm/cancel hints and clickable hints match Enter/Esc', async () => {
  const onResponse = mock(() => {})
  const view = mountDialog(
    <LspRecommendationMenu
      pluginName="demo-lsp"
      pluginDescription="Demo LSP plugin for tests"
      fileExtension=".ts"
      onResponse={onResponse}
    />,
  )
  try {
    await view.show()
    const lines = screenLines(view.ink)
    expect(lines.some(l => l.includes('Enter to confirm'))).toBe(true)
    expect(lines.some(l => l.includes('←/Esc to cancel'))).toBe(true)
    expect(lines.some(l => l.includes('to close'))).toBe(false)

    expect(clickText(view, '←/Esc to cancel')).toBe(true)
    await settle(150)
    expect(onResponse).toHaveBeenLastCalledWith('no')

    onResponse.mockClear()
    expect(clickText(view, 'Enter to confirm')).toBe(true)
    await settle(150)
    expect(onResponse).toHaveBeenLastCalledWith('yes')

    onResponse.mockClear()
    view.stdin.write('\x1b[B')
    await settle(150)
    view.stdin.write('\x1b[B')
    await settle(150)
    expect(clickText(view, 'Enter to confirm')).toBe(true)
    await settle(150)
    expect(onResponse).toHaveBeenLastCalledWith('never')
  } finally {
    view.app.unmount()
  }
}, 20_000)

test('SelectEventMode shows select/close hints wired to focused event and cancel', async () => {
  const onSelectEvent = mock(() => {})
  const onCancel = mock(() => {})
  const hookEventMetadata = {
    PreToolUse: {
      summary: 'Before tool execution',
      description: 'PreToolUse hook description',
    },
    PostToolUse: {
      summary: 'After tool execution',
      description: 'PostToolUse hook description',
    },
  } as unknown as Record<HookEvent, HookEventMetadata>

  const view = mountDialog(
    <SelectEventMode
      hookEventMetadata={hookEventMetadata}
      hooksByEvent={{ PreToolUse: 1 }}
      totalHooksCount={1}
      restrictedByPolicy={false}
      onSelectEvent={onSelectEvent}
      onCancel={onCancel}
    />,
  )
  try {
    await view.show()
    const lines = screenLines(view.ink)
    expect(lines.some(l => l.includes('Enter to select'))).toBe(true)
    expect(lines.some(l => l.includes('←/Esc to close'))).toBe(true)
    expect(lines.some(l => l.includes('Enter to confirm'))).toBe(false)

    expect(clickText(view, 'Enter to select')).toBe(true)
    await settle(150)
    expect(onSelectEvent).toHaveBeenLastCalledWith('PreToolUse')

    onSelectEvent.mockClear()
    view.stdin.write('\x1b[B')
    await settle(150)
    expect(clickText(view, 'Enter to select')).toBe(true)
    await settle(150)
    expect(onSelectEvent).toHaveBeenLastCalledWith('PostToolUse')

    expect(clickText(view, '←/Esc to close')).toBe(true)
    await settle(150)
    expect(onCancel).toHaveBeenCalledTimes(1)
  } finally {
    view.app.unmount()
  }
}, 20_000)

function makeCustomAgent(): AgentDefinition {
  return {
    agentType: 'demo-agent',
    whenToUse: 'Use for demo tasks',
    source: 'projectSettings',
    getSystemPrompt: () => 'You are a demo agent.',
    baseDir: '/tmp/demo',
    filename: 'demo-agent',
  }
}

test('AgentsMenu delete confirm uses only the new footer (no legacy input guide)', async () => {
  const onExit = mock(() => {})
  const agent = makeCustomAgent()
  const view = mountDialog(<AgentsMenu tools={[]} onExit={onExit} />, {
    setupStore: store => {
      store.setState(prev => ({
        ...prev,
        agentDefinitions: {
          activeAgents: [agent],
          allAgents: [agent],
        },
      }))
    },
  })
  try {
    await view.show()
    let lines = screenLines(view.ink)
    expect(lines.some(l => l.includes('Create new agent'))).toBe(true)
    expect(lines.some(l => l.includes('demo-agent'))).toBe(true)

    // Move off "Create new agent" onto the custom agent and open its menu.
    view.stdin.write('\x1b[B')
    await settle(200)
    view.stdin.write('\r')
    await settle(250)

    lines = screenLines(view.ink)
    expect(lines.some(l => l.includes('View agent'))).toBe(true)

    // Move from "View agent" to "Delete agent" and open the confirmation.
    view.stdin.write('\x1b[B')
    await settle(150)
    view.stdin.write('\x1b[B')
    await settle(150)
    view.stdin.write('\r')
    await settle(250)

    lines = screenLines(view.ink)
    expect(
      lines.some(l => l.includes('Are you sure you want to delete the agent')),
    ).toBe(true)
    expect(lines.some(l => l.includes('Enter to select'))).toBe(true)
    expect(lines.some(l => l.includes('←/Esc to cancel'))).toBe(true)
    // Legacy Dialog input guide must not render alongside the footer.
    expect(lines.some(l => l.includes('Enter to confirm'))).toBe(false)
    expect(lines.some(l => l.includes('←/Esc to close'))).toBe(false)
    expect(
      lines.some(l => l.includes('Enter to confirm · ←/Esc to close')),
    ).toBe(false)
  } finally {
    view.app.unmount()
  }
}, 30_000)
