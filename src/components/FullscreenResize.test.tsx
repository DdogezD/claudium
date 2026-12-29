import { beforeEach, expect, test } from 'bun:test'
import { PassThrough, Writable } from 'node:stream'
import { renderSync } from '../ink/root.js'
import instances from '../ink/instances.js'
import { AlternateScreen } from '../ink/components/AlternateScreen.js'
import type { ScrollBoxHandle } from '../ink/components/ScrollBox.js'
import { AppStoreContext, getDefaultAppState } from '../state/AppState.js'
import { createStore } from '../state/store.js'
import { getEmptyToolPermissionContext } from '../Tool.js'
import { getMemoryFiles } from '../utils/claudemd.js'
import { resetSettingsCache } from '../utils/settings/settingsCache.js'
import { FullscreenLayout } from './FullscreenLayout.js'
import PromptInput from './PromptInput/PromptInput.js'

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

function makeStdout(cols: number, rows: number): NodeJS.WriteStream {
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
    lines.push(line)
  }
  return lines
}

// The custom yoga engine's multi-entry layout cache could be hit on a
// performLayout=true call, restoring w/h and returning early — skipping
// STEP 5 child positioning. After a terminal resize, rows with
// justifyContent="space-between" (the footer's right-aligned context
// indicator) kept their children at the old width's coordinates.
test('resizing fullscreen repositions right-aligned footer items', async () => {
  const store = createStore(getDefaultAppState())
  const stdout = makeStdout(100, 30)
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
    await new Promise(r => setTimeout(r, 200))
    const ink = instances.get(stdout) as unknown as InkLike
    ink.setAltScreenActive(true, true)
    app.rerender(element)
    await new Promise(r => setTimeout(r, 150))

    const before = screenLines(ink)
    const indicatorBefore = before.find(l => /\d+(\.\d+)?[KM]/.test(l) && l.includes('·'))
    expect(indicatorBefore).toBeDefined()
    // Right-aligned: the indicator text ends near the right edge on 100 cols.
    expect(indicatorBefore!.trimEnd().length).toBeGreaterThan(90)
    expect(indicatorBefore!.trimEnd().length).toBeLessThanOrEqual(100)

    // Grow the terminal.
    ;(stdout as unknown as { columns: number }).columns = 120
    stdout.emit('resize')
    await new Promise(r => setTimeout(r, 300))

    const after = screenLines(ink)
    const indicatorAfter = after.find(l => /\d+(\.\d+)?[KM]/.test(l) && l.includes('·'))
    expect(indicatorAfter).toBeDefined()
    // The indicator must have moved to the new right edge, not stayed at ~98.
    const end = indicatorAfter!.trimEnd().length
    expect(end).toBeGreaterThan(112)
    expect(end).toBeLessThanOrEqual(120)

    // Shrink back.
    ;(stdout as unknown as { columns: number }).columns = 90
    stdout.emit('resize')
    await new Promise(r => setTimeout(r, 300))
    const afterShrink = screenLines(ink)
    const indicatorShrunk = afterShrink.find(l => /\d+(\.\d+)?[KM]/.test(l) && l.includes('·'))
    expect(indicatorShrunk).toBeDefined()
    expect(indicatorShrunk!.trimEnd().length).toBeLessThanOrEqual(90)
    expect(indicatorShrunk!.trimEnd().length).toBeGreaterThan(82)
  } finally {
    app.unmount()
  }
}, 15_000)
