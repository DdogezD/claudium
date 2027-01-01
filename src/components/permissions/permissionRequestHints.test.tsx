import { afterEach, beforeEach, expect, mock, spyOn, test } from 'bun:test'
import { PassThrough, Writable } from 'node:stream'
import React, { useState } from 'react'
import { renderSync } from '../../ink/root.js'
import instances from '../../ink/instances.js'
import { AlternateScreen } from '../../ink/components/AlternateScreen.js'
import type { ScrollBoxHandle } from '../../ink/components/ScrollBox.js'
import { Box, Text } from '../../ink.js'
import { FullscreenLayout } from '../FullscreenLayout.js'
import {
  AppStoreContext,
  getDefaultAppState,
  type AppStateStore,
} from '../../state/AppState.js'
import { createStore } from '../../state/store.js'
import { KeybindingSetup } from '../../keybindings/KeybindingProviderSetup.js'
import * as editor from '../../utils/editor.js'
import * as plans from '../../utils/plans.js'
import * as permissionsLoader from '../../utils/permissions/permissionsLoader.js'
import * as sandboxAdapter from '../../utils/sandbox/sandbox-adapter.js'
import { EnterPlanModePermissionRequest } from './EnterPlanModePermissionRequest/EnterPlanModePermissionRequest.js'
import { ExitPlanModePermissionRequest } from './ExitPlanModePermissionRequest/ExitPlanModePermissionRequest.js'
import { ProposeGoalPermissionRequest } from './ProposeGoalPermissionRequest/ProposeGoalPermissionRequest.js'
import { WebFetchPermissionRequest } from './WebFetchPermissionRequest/WebFetchPermissionRequest.js'
import { SandboxPermissionRequest } from './SandboxPermissionRequest.js'

;(globalThis as { MACRO?: unknown }).MACRO ??= {
  VERSION: '0.0.0-test',
  BUILD_TIME: 'test',
  PACKAGE_URL: 'test',
}

let planContent = '# Ship the feature\n'

beforeEach(() => {
  process.env.USER_TYPE = 'external'
  process.env.NODE_ENV = 'test'
  planContent = '# Ship the feature\n'
  spyOn(plans, 'getPlan').mockImplementation(() => planContent)
  spyOn(plans, 'getPlanFilePath').mockReturnValue('/tmp/plan.md')
  spyOn(editor, 'getExternalEditor').mockReturnValue('code')
  spyOn(permissionsLoader, 'shouldShowAlwaysAllowOptions').mockReturnValue(true)
  spyOn(
    sandboxAdapter,
    'shouldAllowManagedSandboxDomainsOnly',
  ).mockReturnValue(false)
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

const mounted: Array<{ unmount(): void }> = []

afterEach(() => {
  for (const app of mounted.splice(0)) {
    app.unmount()
  }
  mock.restore()
})

function makeStdout(cols = 120, rows = 45): NodeJS.WriteStream {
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

async function settle(ms = 200): Promise<void> {
  await new Promise(resolve => setTimeout(resolve, ms))
}

function makeStore(mode: 'default' | 'plan' = 'default'): AppStateStore {
  const store = createStore(getDefaultAppState())
  store.setState(prev => ({
    ...prev,
    toolPermissionContext: {
      ...prev.toolPermissionContext,
      mode,
      isAutoModeAvailable: false,
    },
  }))
  return store
}

async function mountPrompt(
  renderNode: () => React.ReactNode,
  options: { store?: AppStateStore; cols?: number; rows?: number } = {},
) {
  const store = options.store ?? makeStore()
  const stdout = makeStdout(options.cols, options.rows)
  const stdin = makeStdin()
  const buildElement = () => (
    <AppStoreContext.Provider value={store}>
      <KeybindingSetup>
        <AlternateScreen mouseTracking={true}>{renderNode()}</AlternateScreen>
      </KeybindingSetup>
    </AppStoreContext.Provider>
  )
  const app = renderSync(buildElement(), {
    stdout,
    stdin,
    patchConsole: false,
    exitOnCtrlC: false,
  })
  mounted.push(app)
  await settle()
  const ink = instances.get(stdout) as unknown as InkLike
  ink.setAltScreenActive(true, true)
  app.rerender(buildElement())
  await settle()
  return { app, ink, stdin }
}

/**
 * Click a rendered ASCII substring by matching it against individual screen
 * cells, so wide or ambiguous-width glyphs earlier on the row cannot shift
 * the coordinates. The substring must lie inside a clickable hint node.
 */
async function clickText(ink: InkLike, text: string): Promise<void> {
  const s = ink.frontFrame.screen
  const cellChar = (x: number, y: number) =>
    s.charPool.get(s.cells[(y * s.width + x) * 2]!)
  const lines = screenLines(ink)
  for (let y = 0; y < s.height; y++) {
    if (!lines[y]!.includes(text)) continue
    for (let x = 0; x <= s.width - text.length; x++) {
      let match = true
      for (let i = 0; i < text.length; i++) {
        if (cellChar(x + i, y) !== text[i]) {
          match = false
          break
        }
      }
      if (match) {
        expect(ink.dispatchClick(x, y)).toBe(true)
        await settle()
        return
      }
    }
  }
  throw new Error(`Clickable text not found on screen: ${text}`)
}

function makePromptProps(options: {
  toolName: string
  input: Record<string, unknown>
  assistantMessageId?: string
}) {
  const onDone = mock(() => {})
  const onReject = mock(() => {})
  const toolOnAllow = mock(() => {})
  const toolOnReject = mock(() => {})
  const toolUseConfirm = {
    assistantMessage: {
      message: {
        id: options.assistantMessageId ?? 'msg_1',
        usage: { input_tokens: 10, output_tokens: 4 },
      },
    },
    tool: { name: options.toolName },
    input: options.input,
    permissionResult: { behavior: 'ask' },
    description: '',
    onAllow: toolOnAllow,
    onReject: toolOnReject,
    onAbort: mock(() => {}),
    onUserInteraction: mock(() => {}),
    onDismissCheckmark: mock(() => {}),
    recheckPermission: async () => {},
    permissionPromptStartTimeMs: Date.now(),
    toolUseContext: {},
    toolUseID: 'toolu_1',
  } as never
  return { toolUseConfirm, onDone, onReject, toolOnAllow, toolOnReject }
}

function expectsHints(lines: string[]): void {
  expect(lines.some(l => l.includes('Enter to confirm'))).toBe(true)
  expect(lines.some(l => l.includes('Esc to cancel'))).toBe(true)
}

test('EnterPlanModePermissionRequest hints confirm focused option and cancel rejects', async () => {
  {
    const { toolUseConfirm, onDone, onReject, toolOnAllow, toolOnReject } =
      makePromptProps({ toolName: 'EnterPlanMode', input: {} })
    const view = await mountPrompt(
      () => (
        <EnterPlanModePermissionRequest
          toolUseConfirm={toolUseConfirm}
          toolUseContext={{} as never}
          onDone={onDone}
          onReject={onReject}
          verbose={false}
          workerBadge={undefined}
        />
      ),
      { store: makeStore('default') },
    )
    expectsHints(screenLines(view.ink))

    await clickText(view.ink, 'cancel')
    expect(onDone).toHaveBeenCalledTimes(1)
    expect(onReject).toHaveBeenCalledTimes(1)
    expect(toolOnReject).toHaveBeenCalledTimes(1)
    expect(toolOnAllow).not.toHaveBeenCalled()
  }

  {
    const { toolUseConfirm, onDone, onReject, toolOnAllow } = makePromptProps({
      toolName: 'EnterPlanMode',
      input: {},
    })
    const view = await mountPrompt(
      () => (
        <EnterPlanModePermissionRequest
          toolUseConfirm={toolUseConfirm}
          toolUseContext={{} as never}
          onDone={onDone}
          onReject={onReject}
          verbose={false}
          workerBadge={undefined}
        />
      ),
      { store: makeStore('default') },
    )

    await clickText(view.ink, 'Enter to confirm')
    expect(onDone).toHaveBeenCalledTimes(1)
    expect(toolOnAllow).toHaveBeenCalledWith({}, [
      { type: 'setMode', mode: 'plan', destination: 'session' },
    ])
    expect(onReject).not.toHaveBeenCalled()
  }

  {
    const { toolUseConfirm, onDone, onReject, toolOnAllow, toolOnReject } =
      makePromptProps({ toolName: 'EnterPlanMode', input: {} })
    const view = await mountPrompt(
      () => (
        <EnterPlanModePermissionRequest
          toolUseConfirm={toolUseConfirm}
          toolUseContext={{} as never}
          onDone={onDone}
          onReject={onReject}
          verbose={false}
          workerBadge={undefined}
        />
      ),
      { store: makeStore('default') },
    )

    // Arrow down moves focus to "No"; the Enter hint must use that option.
    view.stdin.write('\x1b[B')
    await settle()
    await clickText(view.ink, 'Enter to confirm')
    expect(onDone).toHaveBeenCalledTimes(1)
    expect(onReject).toHaveBeenCalledTimes(1)
    expect(toolOnReject).toHaveBeenCalledTimes(1)
    expect(toolOnAllow).not.toHaveBeenCalled()
  }
}, 20_000)

test('ProposeGoalPermissionRequest renders hints and cancel declines', async () => {
  const { toolUseConfirm, onDone, onReject, toolOnAllow, toolOnReject } =
    makePromptProps({
      toolName: 'ProposeGoal',
      input: { condition: 'Ship the feature' },
    })
  const view = await mountPrompt(() => (
    <ProposeGoalPermissionRequest
      toolUseConfirm={toolUseConfirm}
      toolUseContext={{} as never}
      onDone={onDone}
      onReject={onReject}
      verbose={false}
      workerBadge={undefined}
    />
  ))
  expectsHints(screenLines(view.ink))

  await clickText(view.ink, 'cancel')
  expect(onDone).toHaveBeenCalledTimes(1)
  expect(onReject).toHaveBeenCalledTimes(1)
  expect(toolOnReject).toHaveBeenCalledTimes(1)
  expect(toolOnAllow).not.toHaveBeenCalled()
}, 20_000)

test('WebFetchPermissionRequest renders hints and cancel rejects', async () => {
  const { toolUseConfirm, onDone, onReject, toolOnAllow, toolOnReject } =
    makePromptProps({
      toolName: 'WebFetch',
      input: { url: 'https://example.com/page', prompt: 'summarize' },
      assistantMessageId: 'msg_webfetch',
    })
  const view = await mountPrompt(() => (
    <WebFetchPermissionRequest
      toolUseConfirm={toolUseConfirm}
      toolUseContext={{} as never}
      onDone={onDone}
      onReject={onReject}
      verbose={false}
      workerBadge={undefined}
    />
  ))
  expectsHints(screenLines(view.ink))

  await clickText(view.ink, 'cancel')
  expect(onDone).toHaveBeenCalledTimes(1)
  expect(onReject).toHaveBeenCalledTimes(1)
  expect(toolOnReject).toHaveBeenCalledTimes(1)
  expect(toolOnAllow).not.toHaveBeenCalled()
}, 20_000)

test('SandboxPermissionRequest renders hints, drops inline esc label, and cancel denies', async () => {
  const onUserResponse = mock(() => {})
  const view = await mountPrompt(() => (
    <SandboxPermissionRequest
      hostPattern={{ host: 'example.com' } as never}
      onUserResponse={onUserResponse}
    />
  ))
  const lines = screenLines(view.ink)
  expectsHints(lines)
  expect(
    lines.some(l =>
      l.includes('No, and tell Claudium what to do differently'),
    ),
  ).toBe(true)
  expect(lines.every(l => !l.includes('(esc)'))).toBe(true)

  await clickText(view.ink, 'cancel')
  expect(onUserResponse).toHaveBeenCalledTimes(1)
  expect(onUserResponse).toHaveBeenCalledWith({
    allow: false,
    persistToSettings: false,
  })
}, 20_000)

test('ExitPlanModePermissionRequest inline dialog renders hints and cancel rejects', async () => {
  const { toolUseConfirm, onDone, onReject, toolOnAllow, toolOnReject } =
    makePromptProps({
      toolName: 'ExitPlanMode',
      input: { allowedPrompts: [] },
    })
  const view = await mountPrompt(
    () => (
      <ExitPlanModePermissionRequest
        toolUseConfirm={toolUseConfirm}
        toolUseContext={{} as never}
        onDone={onDone}
        onReject={onReject}
        verbose={false}
        workerBadge={undefined}
      />
    ),
    { store: makeStore('plan') },
  )
  const lines = screenLines(view.ink)
  expectsHints(lines)
  expect(lines.some(l => l.includes('ctrl-g to edit in IDE'))).toBe(true)

  await clickText(view.ink, 'cancel')
  expect(onDone).toHaveBeenCalledTimes(1)
  expect(onReject).toHaveBeenCalledTimes(1)
  expect(toolOnReject).toHaveBeenCalledTimes(1)
  expect(toolOnAllow).not.toHaveBeenCalled()
}, 20_000)

test('ExitPlanModePermissionRequest sticky footer renders hints and cancel rejects', async () => {
  const { toolUseConfirm, onDone, onReject, toolOnAllow, toolOnReject } =
    makePromptProps({
      toolName: 'ExitPlanMode',
      input: { allowedPrompts: [] },
    })
  const transcriptRef = React.createRef<ScrollBoxHandle>()
  const modalScrollRef = React.createRef<ScrollBoxHandle>()

  function Harness() {
    const [footer, setFooter] = useState<React.ReactNode>(null)
    return (
      <FullscreenLayout
        scrollRef={transcriptRef}
        modalScrollRef={modalScrollRef}
        scrollable={
          <Box flexDirection="column" paddingX={2}>
            <Text>conversation message</Text>
          </Box>
        }
        overlay={
          <ExitPlanModePermissionRequest
            toolUseConfirm={toolUseConfirm}
            toolUseContext={{} as never}
            onDone={onDone}
            onReject={onReject}
            verbose={false}
            workerBadge={undefined}
            setStickyFooter={setFooter}
          />
        }
        bottom={
          <Box flexDirection="row" width="100%" alignItems="flex-end">
            <Box flexDirection="column" flexGrow={1}>
              {footer}
            </Box>
          </Box>
        }
      />
    )
  }

  const view = await mountPrompt(() => <Harness />, {
    store: makeStore('plan'),
  })
  const lines = screenLines(view.ink)
  expect(lines.some(l => l.includes('Would you like to proceed?'))).toBe(
    true,
  )
  expectsHints(lines)
  expect(lines.some(l => l.includes('ctrl-g to edit in IDE'))).toBe(true)

  await clickText(view.ink, 'cancel')
  expect(onDone).toHaveBeenCalledTimes(1)
  expect(onReject).toHaveBeenCalledTimes(1)
  expect(toolOnReject).toHaveBeenCalledTimes(1)
  expect(toolOnAllow).not.toHaveBeenCalled()
}, 20_000)

test('ExitPlanModePermissionRequest empty plan renders hints and wires Enter/cancel', async () => {
  planContent = ''

  {
    const { toolUseConfirm, onDone, onReject, toolOnAllow, toolOnReject } =
      makePromptProps({
        toolName: 'ExitPlanMode',
        input: { allowedPrompts: [] },
      })
    const view = await mountPrompt(
      () => (
        <ExitPlanModePermissionRequest
          toolUseConfirm={toolUseConfirm}
          toolUseContext={{} as never}
          onDone={onDone}
          onReject={onReject}
          verbose={false}
          workerBadge={undefined}
        />
      ),
      { store: makeStore('plan') },
    )
    expectsHints(screenLines(view.ink))

    await clickText(view.ink, 'cancel')
    expect(onDone).toHaveBeenCalledTimes(1)
    expect(onReject).toHaveBeenCalledTimes(1)
    expect(toolOnReject).toHaveBeenCalledTimes(1)
    expect(toolOnAllow).not.toHaveBeenCalled()
  }

  {
    const { toolUseConfirm, onDone, onReject, toolOnAllow } = makePromptProps({
      toolName: 'ExitPlanMode',
      input: { allowedPrompts: [] },
    })
    const view = await mountPrompt(
      () => (
        <ExitPlanModePermissionRequest
          toolUseConfirm={toolUseConfirm}
          toolUseContext={{} as never}
          onDone={onDone}
          onReject={onReject}
          verbose={false}
          workerBadge={undefined}
        />
      ),
      { store: makeStore('plan') },
    )

    await clickText(view.ink, 'Enter to confirm')
    expect(onDone).toHaveBeenCalledTimes(1)
    expect(toolOnAllow).toHaveBeenCalledWith({}, [
      { type: 'setMode', mode: 'default', destination: 'session' },
    ])
    expect(onReject).not.toHaveBeenCalled()
  }
}, 20_000)
