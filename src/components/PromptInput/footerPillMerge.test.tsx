import { afterEach, beforeEach, expect, test } from 'bun:test'
import { PassThrough, Writable } from 'node:stream'
import React from 'react'
import { getSessionId } from '../../bootstrap/state.js'
import instances from '../../ink/instances.js'
import { renderSync } from '../../ink/root.js'
import type { ScrollBoxHandle } from '../../ink/components/ScrollBox.js'
import { AlternateScreen } from '../../ink/components/AlternateScreen.js'
import { createTaskStateBase } from '../../Task.js'
import { clearGoal, pauseGoal, setGoal } from '../../services/goal/goalState.js'
import { AppStoreContext, getDefaultAppState } from '../../state/AppState.js'
import { createStore } from '../../state/store.js'
import { getEmptyToolPermissionContext } from '../../Tool.js'
import { getMemoryFiles } from '../../utils/claudemd.js'
import { resetSettingsCache } from '../../utils/settings/settingsCache.js'
import { KeybindingProvider } from '../../keybindings/KeybindingContext.js'
import { DEFAULT_BINDINGS } from '../../keybindings/defaultBindings.js'
import { parseBindings } from '../../keybindings/parser.js'
import type {
  KeybindingContextName,
  ParsedKeystroke,
} from '../../keybindings/types.js'
import { FullscreenLayout } from '../FullscreenLayout.js'
import PromptInput from './PromptInput.js'
import { TasksDialog } from '../tasks/TasksDialog.js'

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
  clearGoal()
  clearGoal(getSessionId())
  for (const [key, value] of saved) {
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
})

type InkLike = {
  setAltScreenActive(active: boolean, mouseTracking?: boolean): void
  dispatchClick(col: number, row: number): boolean
  frontFrame: {
    screen: {
      width: number
      height: number
      cells: Int32Array
      charPool: { get(id: number): string }
    }
  }
}

function makeStdout(): NodeJS.WriteStream {
  return Object.assign(
    new Writable({
      write(_chunk: unknown, _encoding: unknown, done: () => void) {
        done()
      },
    }),
    { columns: 120, rows: 30, isTTY: true },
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

function makeTeammateTask(id: string, agentName: string) {
  return {
    ...createTaskStateBase(id, 'in_process_teammate', `teammate ${agentName}`),
    type: 'in_process_teammate',
    status: 'running',
    identity: {
      agentId: `${agentName}@team`,
      agentName,
      teamName: 'team',
      planModeRequired: false,
      parentSessionId: 'parent',
    },
    prompt: 'do work',
    awaitingPlanApproval: false,
    permissionMode: 'default',
    pendingUserMessages: [],
    isIdle: false,
    shutdownRequested: false,
    lastReportedToolCount: 0,
    lastReportedTokenCount: 0,
  } as never
}

function mountPromptInput(
  tasks: Record<string, unknown> = {},
  opts: { isLoading?: boolean } = {},
) {
  const store = createStore(getDefaultAppState())
  store.setState(prev => ({
    ...prev,
    settings: { ...prev.settings, statusLine: undefined },
    tasks: tasks as never,
  }))
  const openedDialogs: Array<string | boolean> = []
  const stdout = makeStdout()
  const stdin = makeStdin()
  const scrollRef = { current: null as ScrollBoxHandle | null }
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
  const element = (
    <AppStoreContext.Provider value={store}>
      <KeybindingProvider
        bindings={bindings}
        pendingChordRef={pendingChordRef}
        pendingChord={null}
        setPendingChord={() => {}}
        activeContexts={new Set<KeybindingContextName>()}
        registerActiveContext={() => {}}
        unregisterActiveContext={() => {}}
        handlerRegistryRef={handlerRegistryRef}
      >
        <AlternateScreen mouseTracking={true}>
          <FullscreenLayout
            scrollRef={scrollRef as never}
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
                isLoading={opts.isLoading ?? false}
                verbose={false}
                messages={[]}
                input=""
                onInputChange={() => {}}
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
                setShowTasksDialog={show => openedDialogs.push(show)}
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
  const app = renderSync(element, {
    stdout,
    stdin,
    patchConsole: false,
    exitOnCtrlC: false,
  })
  return {
    app,
    store,
    stdin,
    ink: instances.get(stdout) as unknown as InkLike,
    rerender: () => app.rerender(element),
    openedDialogs,
  }
}

async function settle(ms = 150): Promise<void> {
  await new Promise(resolve => setTimeout(resolve, ms))
}

async function firstPaint(view: ReturnType<typeof mountPromptInput>) {
  await settle(200)
  view.ink.setAltScreenActive(true, true)
  view.rerender()
  await settle(150)
  return screenLines(view.ink)
}

test('goal and background tasks render as one footer pill with comma-joined labels', async () => {
  setGoal('All tests pass')
  const view = mountPromptInput({
    'agent-1': makeAgentTask('agent-1'),
    'agent-2': makeAgentTask('agent-2'),
  }, { isLoading: true })
  try {
    const lines = await firstPaint(view)
    const pillLine = lines.find(line => line.includes('goal running'))
    expect(pillLine).toBeDefined()
    expect(pillLine).toContain('goal running, 2 agents running')
    expect(pillLine).not.toContain('goal running · 2 agents running')
  } finally {
    view.app.unmount()
  }
}, 15_000)

test('plan status uses plan noun and paused state is shown', async () => {
  setGoal('Implement the approved plan: Ship it', { kind: 'plan', title: 'Ship it' })
  const view = mountPromptInput({ 'agent-1': makeAgentTask('agent-1') }, { isLoading: true })
  try {
    let lines = await firstPaint(view)
    let pillLine = lines.find(line => line.includes('plan running'))
    expect(pillLine).toContain('plan running, 1 agent running')
  } finally {
    view.app.unmount()
  }

  setGoal('All tests pass')
  pauseGoal(getSessionId(), 'Stopped by user')
  const pausedView = mountPromptInput({ 'agent-1': makeAgentTask('agent-1') })
  try {
    const lines = await firstPaint(pausedView)
    const pillLine = lines.find(line => line.includes('goal paused'))
    expect(pillLine).toContain('goal paused, 1 agent running')
  } finally {
    pausedView.app.unmount()
  }
}, 15_000)

test('idle session with an active goal shows idle instead of running', async () => {
  setGoal('All tests pass')
  const view = mountPromptInput()
  try {
    const lines = await firstPaint(view)
    expect(lines.some(line => line.includes('goal idle'))).toBe(true)
    expect(lines.some(line => line.includes('goal running'))).toBe(false)
  } finally {
    view.app.unmount()
  }
}, 15_000)

test('goal alone renders a pill and remains one navigation stop', async () => {
  setGoal('All tests pass')
  const view = mountPromptInput({}, { isLoading: true })
  try {
    const lines = await firstPaint(view)
    const pillLine = lines.find(line => line.includes('goal running'))
    expect(pillLine).toBeDefined()
    expect(pillLine).not.toContain(',')

    view.stdin.write('\x1b[B')
    await settle(150)
    expect(view.store.getState().footerSelection).toBe('tasks')
    expect(view.openedDialogs.length).toBe(0)

    view.stdin.write('\x1b[B')
    await settle(150)
    expect(view.openedDialogs).toEqual([true])
    expect(view.store.getState().footerSelection).toBe(null)
  } finally {
    view.app.unmount()
  }
}, 15_000)

test('down arrow selects the merged pill once and second down opens tasks', async () => {
  setGoal('All tests pass')
  const view = mountPromptInput({
    'agent-1': makeAgentTask('agent-1'),
    'agent-2': makeAgentTask('agent-2'),
  })
  try {
    await firstPaint(view)

    view.stdin.write('\x1b[B')
    await settle(150)
    expect(view.store.getState().footerSelection).toBe('tasks')
    expect(view.openedDialogs.length).toBe(0)

    const selectedLines = screenLines(view.ink)
    expect(selectedLines.some(line => line.includes('Enter to view'))).toBe(true)

    view.stdin.write('\x1b[B')
    await settle(150)
    expect(view.openedDialogs).toEqual([true])
    expect(view.store.getState().footerSelection).toBe(null)
  } finally {
    view.app.unmount()
  }
}, 15_000)

// Mouse mirrors the keyboard two-step (↓ selects, Enter opens): the first
// click on the merged pill only selects it, the second opens the dialog.
test('first click on the merged pill selects it, second click opens the dialog', async () => {
  const view = mountPromptInput({
    'agent-1': makeAgentTask('agent-1'),
    'agent-2': makeAgentTask('agent-2'),
  })
  try {
    const lines = await firstPaint(view)
    const row = lines.findIndex(line => line.includes('2 agents running'))
    expect(row).toBeGreaterThanOrEqual(0)
    const col = lines[row]!.indexOf('2 agents running')

    expect(view.ink.dispatchClick(col, row)).toBe(true)
    await settle(150)
    expect(view.store.getState().footerSelection).toBe('tasks')
    expect(view.openedDialogs.length).toBe(0)

    expect(view.ink.dispatchClick(col, row)).toBe(true)
    await settle(150)
    expect(view.openedDialogs).toEqual([true])
    expect(view.store.getState().footerSelection).toBe(null)
  } finally {
    view.app.unmount()
  }
}, 15_000)

// Same two-step for teammate pills: first click selects the agent row,
// second click enters the teammate view.
test('first click on a teammate pill selects it, second click enters the view', async () => {
  const view = mountPromptInput({
    'tm-1': makeTeammateTask('tm-1', 'alice'),
  })
  try {
    const lines = await firstPaint(view)
    const row = lines.findIndex(line => line.includes('@alice'))
    expect(row).toBeGreaterThanOrEqual(0)
    const col = lines[row]!.indexOf('@alice')

    expect(view.ink.dispatchClick(col, row)).toBe(true)
    await settle(150)
    expect(view.store.getState().footerSelection).toBe('tasks')
    expect(view.store.getState().viewingAgentTaskId).toBeUndefined()

    expect(view.ink.dispatchClick(col, row)).toBe(true)
    await settle(150)
    expect(view.store.getState().viewingAgentTaskId).toBe('tm-1')
    expect(view.store.getState().viewSelectionMode).toBe('viewing-agent')
  } finally {
    view.app.unmount()
  }
}, 15_000)

test('tasks only footer label is unchanged', async () => {
  const view = mountPromptInput({
    'agent-1': makeAgentTask('agent-1'),
    'agent-2': makeAgentTask('agent-2'),
  })
  try {
    const lines = await firstPaint(view)
    expect(lines.some(line => line.includes('2 agents running'))).toBe(true)
    expect(lines.some(line => line.includes('goal running'))).toBe(false)
  } finally {
    view.app.unmount()
  }
}, 15_000)

test('Tasks dialog subtitle includes plan/goal status', async () => {
  setGoal('Implement the approved plan: Ship it', { kind: 'plan', title: 'Ship it' })
  const store = createStore(getDefaultAppState())
  store.setState(prev => ({
    ...prev,
    tasks: {
      'agent-1': makeAgentTask('agent-1'),
      'agent-2': makeAgentTask('agent-2'),
    } as never,
  }))
  const stdout = makeStdout()
  const stdin = makeStdin()
  const scrollRef = React.createRef<ScrollBoxHandle>()
  const modalScrollRef = React.createRef<ScrollBoxHandle>()
  const element = (
    <AppStoreContext.Provider value={store}>
      <AlternateScreen mouseTracking={true}>
        <FullscreenLayout
          scrollRef={scrollRef}
          modalScrollRef={modalScrollRef as never}
          scrollable={<></>}
          modal={<TasksDialog onDone={() => {}} />}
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
  try {
    await settle(250)
    const ink = instances.get(stdout) as unknown as InkLike
    ink.setAltScreenActive(true, true)
    app.rerender(element)
    await settle(250)
    const lines = screenLines(ink)
    const subtitle = lines.find(line => line.includes('Plan active'))
    expect(subtitle).toBeDefined()
    expect(subtitle).toContain('2 active agents')
  } finally {
    app.unmount()
  }
}, 20_000)
