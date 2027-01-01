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

const LONG_DRAFT = Array.from(
  { length: 60 },
  (_, i) => `L${String(i).padStart(2, '0')}:abcdefghijabcdefghij`,
).join(' ')

function chunkIndices(lines: string[]): number[] {
  const out: number[] = []
  for (const line of lines) {
    for (const match of line.matchAll(/L(\d\d):/g)) out.push(Number(match[1]))
  }
  return out
}

function resize(stdout: NodeJS.WriteStream, columns: number, rows: number): void {
  const s = stdout as unknown as { columns: number; rows: number }
  s.columns = columns
  s.rows = rows
  stdout.emit('resize')
}

async function mountLongPrompt(opts: {
  cols?: number
  rows?: number
  helpOpen?: boolean
} = {}) {
  const store = createStore(getDefaultAppState())
  const stdout = makeStdout(opts.cols ?? 100, opts.rows ?? 30)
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
              input={LONG_DRAFT}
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
              helpOpen={opts.helpOpen ?? false}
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
  await new Promise(r => setTimeout(r, 200))
  const ink = instances.get(stdout) as unknown as InkLike
  ink.setAltScreenActive(true, true)
  app.rerender(element)
  await new Promise(r => setTimeout(r, 150))
  return { app, ink, stdin, stdout }
}

test('shrinking the terminal keeps a long wrapped draft scrollable in the input', async () => {
  const view = await mountLongPrompt()
  try {
    expect(screenLines(view.ink).some(l => l.includes('L59:'))).toBe(true)

    // Narrow + short terminal: the footer switches to its two-row column
    // layout, so the input viewport must shrink to stay inside the bottom
    // slot instead of clipping the cursor line (L58/L59).
    resize(view.stdout, 70, 15)
    await new Promise(r => setTimeout(r, 250))
    let lines = screenLines(view.ink)
    expect(lines.some(l => l.includes('L59:'))).toBe(true)
    const footerIndex = lines.findIndex(l => l.includes('manual approval'))
    expect(footerIndex).toBeGreaterThanOrEqual(0)
    // Input text never bleeds into the footer row.
    expect(lines[footerIndex]).not.toMatch(/L\d\d:/)
    // Budget: 15 rows / 2 = 7, minus 1 margin, 2 border rows and 2 footer
    // rows leaves 2 text rows.
    expect(chunkIndices(lines)).toHaveLength(4)

    const before = Math.min(...chunkIndices(lines))
    for (let i = 0; i < 6; i++) {
      view.stdin.write('\x1b[A')
      await new Promise(r => setTimeout(r, 70))
    }
    lines = screenLines(view.ink)
    expect(Math.min(...chunkIndices(lines))).toBeLessThan(before)
  } finally {
    view.app.unmount()
  }
}, 25_000)

test('opening the help menu shrinks the draft viewport instead of clipping the cursor line', async () => {
  const view = await mountLongPrompt({ helpOpen: true })
  try {
    const lines = screenLines(view.ink)
    // 30 rows / 2 = 15; minus 1 margin, 2 border rows and the 5-6 row help
    // menu footer leaves 6-7 text rows. The cursor line (L57-L59) must stay
    // visible and the rendered rows must fit the budget.
    expect(lines.some(l => l.includes('L59:'))).toBe(true)
    expect(lines.some(l => l.includes('! for bash mode'))).toBe(true)
    const textRows = lines.filter(l => /L\d\d:/.test(l)).length
    expect(textRows).toBeLessThanOrEqual(7)
    expect(textRows).toBeGreaterThanOrEqual(5)
  } finally {
    view.app.unmount()
  }
}, 25_000)
