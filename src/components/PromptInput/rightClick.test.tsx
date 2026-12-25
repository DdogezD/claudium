import { afterEach, beforeEach, expect, test } from 'bun:test'
import { PassThrough, Writable } from 'node:stream'
import { renderSync } from '../../ink/root.js'
import instances from '../../ink/instances.js'
import { AlternateScreen } from '../../ink/components/AlternateScreen.js'
import type { ScrollBoxHandle } from '../../ink/components/ScrollBox.js'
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
  dispatchRightClick(col: number, row: number): boolean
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
    { columns: 100, rows: 30, isTTY: true },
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

function mountPromptInput(input = '') {
  const store = createStore(getDefaultAppState())
  const stdout = makeStdout()
  const stdin = makeStdin()
  const scrollRef = { current: null as ScrollBoxHandle | null }
  const element = (
    <AppStoreContext.Provider value={store}>
      <AlternateScreen mouseTracking={false}>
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
              input={input}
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
              setHelpOpen={() => {}}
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
  }
}

async function settle(ms = 150): Promise<void> {
  await new Promise(resolve => setTimeout(resolve, ms))
}

// Right-click paste used to be wired to the inner text Box only, so only the
// text line itself (minus the mode-indicator column) hit paste. Clicking the
// top/bottom border or the ❯ column was dead, which reads as "the paste area
// is too narrow". The handler must cover the whole prompt box.
test('right-click paste hits the whole prompt box, borders included', async () => {
  const view = mountPromptInput('hello')
  try {
    await settle(200)
    view.ink.setAltScreenActive(true, true)
    view.rerender()
    await settle(150)

    const lines = screenLines(view.ink)
    const inputRow = lines.findIndex(l => l.startsWith('❯'))
    expect(inputRow).toBeGreaterThanOrEqual(0)
    const topBorder = inputRow - 1
    const bottomBorder = inputRow + 1

    // Every row of the prompt box, full width (including the ❯ column).
    for (const row of [topBorder, inputRow, bottomBorder]) {
      for (const col of [0, 1, 2, 50, 99]) {
        expect(view.ink.dispatchRightClick(col, row)).toBe(true)
      }
    }
  } finally {
    view.app.unmount()
  }
}, 15_000)
