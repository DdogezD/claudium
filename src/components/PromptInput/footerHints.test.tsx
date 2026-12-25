import { afterEach, beforeEach, expect, test } from 'bun:test'
import { PassThrough, Writable } from 'node:stream'
import React from 'react'
import { renderSync } from '../../ink/root.js'
import instances from '../../ink/instances.js'
import type { ScrollBoxHandle } from '../../ink/components/ScrollBox.js'
import { AlternateScreen } from '../../ink/components/AlternateScreen.js'
import { AppStoreContext, getDefaultAppState } from '../../state/AppState.js'
import { createStore } from '../../state/store.js'
import { getEmptyToolPermissionContext } from '../../Tool.js'
import { getMemoryFiles } from '../../utils/claudemd.js'
import { resetSettingsCache } from '../../utils/settings/settingsCache.js'
import { FullscreenLayout } from '../FullscreenLayout.js'
import PromptInput from './PromptInput.js'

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

function mountPromptInput() {
  const store = createStore(getDefaultAppState())
  // A user-configured statusLine deliberately suppresses "? for shortcuts";
  // clear it so this test exercises the default footer hints.
  store.setState(prev => ({
    ...prev,
    settings: { ...prev.settings, statusLine: undefined },
  }))
  const stdout = makeStdout()
  const stdin = makeStdin()
  const scrollRef = { current: null as ScrollBoxHandle | null }
  let helpOpenCalls = 0
  const element = (
    <AppStoreContext.Provider value={store}>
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
              isLoading={false}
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
              setShowTasksDialog={() => {}}
              onExit={() => {}}
              onSubmit={async () => {}}
              isSearchingHistory={false}
              setIsSearchingHistory={() => {}}
              helpOpen={false}
              setHelpOpen={() => {
                helpOpenCalls++
              }}
            />
          }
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
  return {
    app,
    ink: instances.get(stdout) as unknown as InkLike,
    rerender: () => app.rerender(element),
    getHelpCalls: () => helpOpenCalls,
  }
}

async function settle(ms = 150): Promise<void> {
  await new Promise(resolve => setTimeout(resolve, ms))
}

// The `? for shortcuts` footer hint used to be plain text; make it a clickable
// hint that toggles the help menu, matching the key it advertises.
test('clicking the footer shortcuts hint opens the help menu', async () => {
  const view = mountPromptInput()
  try {
    await settle(200)
    view.ink.setAltScreenActive(true, true)
    view.rerender()
    await settle(150)

    const lines = screenLines(view.ink)
    const row = lines.findIndex(l => l.includes('? for shortcuts'))
    expect(row).toBeGreaterThanOrEqual(0)
    const col = lines[row]!.indexOf('for shortcuts')
    expect(col).toBeGreaterThanOrEqual(0)

    expect(view.ink.dispatchClick(col, row)).toBe(true)
    expect(view.getHelpCalls()).toBeGreaterThan(0)
  } finally {
    view.app.unmount()
  }
}, 15_000)
