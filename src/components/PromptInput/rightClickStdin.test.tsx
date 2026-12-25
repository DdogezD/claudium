import { afterEach, beforeEach, expect, spyOn, test } from 'bun:test'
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

test('SGR right-click stdin bytes reach the right-click dispatcher', async () => {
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
              input="hello"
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
  try {
    await new Promise(resolve => setTimeout(resolve, 200))
    const ink = instances.get(stdout) as unknown as InkLike
    ink.setAltScreenActive(true, true)
    app.rerender(element)
    await new Promise(resolve => setTimeout(resolve, 150))

    const lines = screenLines(ink)
    const inputRow = lines.findIndex(l => l.startsWith('❯'))
    expect(inputRow).toBeGreaterThanOrEqual(0)
    let pastes = 0
    const clipboard = await import('../../utils/clipboard.js')
    const spy = spyOn(clipboard, 'readClipboardText').mockImplementation(async () => {
      pastes++
      return null
    })

    // Right button press inside the prompt box (1-indexed coords)
    stdin.write(`\x1b[<2;5;${inputRow + 1}M`)
    // Right-button drag motion events (button 0x22 = 34)
    stdin.write(`\x1b[<34;6;${inputRow + 1}M`)
    stdin.write(`\x1b[<34;7;${inputRow + 1}M`)
    stdin.write(`\x1b[<2;5;${inputRow + 1}m`)
    await new Promise(resolve => setTimeout(resolve, 150))

    spy.mockRestore()
    // Only the press should trigger a clipboard read; motion must not re-fire
    // it per cell moved.
    expect(pastes).toBe(1)
  } finally {
    app.unmount()
  }
}, 15_000)
