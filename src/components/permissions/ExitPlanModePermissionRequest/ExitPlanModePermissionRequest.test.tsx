import { afterEach, beforeEach, expect, mock, spyOn, test } from 'bun:test'
import { PassThrough, Writable } from 'node:stream'
import React, { useState } from 'react'
import { renderSync } from '../../../ink/root.js'
import instances from '../../../ink/instances.js'
import { AlternateScreen } from '../../../ink/components/AlternateScreen.js'
import type { ScrollBoxHandle } from '../../../ink/components/ScrollBox.js'
import { Box, Text } from '../../../ink.js'
import { FullscreenLayout } from '../../FullscreenLayout.js'
import { AppStoreContext, getDefaultAppState } from '../../../state/AppState.js'
import { createStore } from '../../../state/store.js'
import { KeybindingSetup } from '../../../keybindings/KeybindingProviderSetup.js'
import * as editor from '../../../utils/editor.js'
import * as plans from '../../../utils/plans.js'
import { ExitPlanModePermissionRequest } from './ExitPlanModePermissionRequest.js'

;(globalThis as { MACRO?: unknown }).MACRO ??= {
  VERSION: '0.0.0-test',
  BUILD_TIME: 'test',
  PACKAGE_URL: 'test',
}

beforeEach(() => {
  process.env.USER_TYPE = 'external'
  process.env.NODE_ENV = 'test'
  spyOn(plans, 'getPlan').mockReturnValue('# Ship the feature\n')
  spyOn(plans, 'getPlanFilePath').mockReturnValue('/tmp/plan.md')
  spyOn(editor, 'getExternalEditor').mockReturnValue('code')
})

afterEach(() => {
  mock.restore()
})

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

async function settle(ms = 200): Promise<void> {
  await new Promise(resolve => setTimeout(resolve, ms))
}

function makeToolUseConfirm(): never {
  return {
    assistantMessage: {
      message: { usage: { input_tokens: 10, output_tokens: 4 } },
    },
    tool: { name: 'ExitPlanMode' },
    input: { allowedPrompts: [] },
    permissionResult: { behavior: 'ask' },
    onAllow: () => {},
    onReject: () => {},
    onAbort: () => {},
    onUserInteraction: () => {},
    onDismissCheckmark: () => {},
    recheckPermission: async () => {},
    permissionPromptStartTimeMs: Date.now(),
    toolUseContext: {},
    toolUseID: 'toolu_1',
    description: '',
  } as never
}

function makeStore() {
  const store = createStore(getDefaultAppState())
  store.setState(prev => ({
    ...prev,
    toolPermissionContext: {
      ...prev.toolPermissionContext,
      mode: 'plan',
      isAutoModeAvailable: false,
    },
  }))
  return store
}

const CTRL_G_LINE = 'ctrl-g to edit in IDE · /tmp/plan.md'

test('fullscreen sticky footer ctrl-g row uses single spaces', async () => {
  const store = makeStore()
  const toolUseConfirm = makeToolUseConfirm()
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
            onDone={() => {}}
            onReject={() => {}}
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

  const stdout = makeStdout()
  const stdin = makeStdin()
  const element = (
    <AppStoreContext.Provider value={store}>
      <KeybindingSetup>
        <AlternateScreen mouseTracking={true}>
          <Harness />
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
    await settle()
    const ink = instances.get(stdout) as unknown as InkLike
    ink.setAltScreenActive(true, true)
    app.rerender(element)
    await settle()

    const lines = screenLines(ink)
    expect(lines.some(l => l.includes('Would you like to proceed?'))).toBe(true)
    const ctrlG = lines.find(l => l.includes('ctrl-g to edit in'))
    expect(ctrlG).toBeDefined()
    expect(ctrlG!.trim()).toBe(CTRL_G_LINE)
  } finally {
    app.unmount()
  }
}, 20_000)

test('inline dialog ctrl-g row uses single spaces', async () => {
  const store = makeStore()
  const stdout = makeStdout()
  const stdin = makeStdin()
  const element = (
    <AppStoreContext.Provider value={store}>
      <KeybindingSetup>
        <AlternateScreen mouseTracking={true}>
          <ExitPlanModePermissionRequest
            toolUseConfirm={makeToolUseConfirm()}
            toolUseContext={{} as never}
            onDone={() => {}}
            onReject={() => {}}
            verbose={false}
            workerBadge={undefined}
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
    await settle()
    const ink = instances.get(stdout) as unknown as InkLike
    ink.setAltScreenActive(true, true)
    app.rerender(element)
    await settle()

    const lines = screenLines(ink)
    const ctrlG = lines.find(l => l.includes('ctrl-g to edit in'))
    expect(ctrlG).toBeDefined()
    expect(ctrlG!.trim()).toBe(CTRL_G_LINE)
  } finally {
    app.unmount()
  }
}, 20_000)
