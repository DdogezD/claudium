import { beforeEach, expect, mock, test } from 'bun:test'
import { PassThrough, Writable } from 'node:stream'
import React from 'react'
import { Jimp } from 'jimp'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { renderSync } from '../ink/root.js'
import instances from '../ink/instances.js'
import { AlternateScreen } from '../ink/components/AlternateScreen.js'
import Image, { clearTerminalImageCache } from '../ink/components/Image.js'
import { AppStoreContext, getDefaultAppState } from '../state/AppState.js'
import { createStore } from '../state/store.js'
import { getMemoryFiles } from '../utils/claudemd.js'
import { resetSettingsCache } from '../utils/settings/settingsCache.js'
import { resetTerminalImageSupport, clearTerminalImageRegistry } from '../utils/terminalImage.js'
import { Text } from '../ink.js'
import { ContextMenuView } from './ContextMenu.js'
import { Dialog } from './design-system/Dialog.js'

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

function makeStdout(cols: number, rows: number): NodeJS.WriteStream {
  return Object.assign(
    new Writable({ write(_c: unknown, _e: unknown, done: () => void) { done() } }),
    { columns: cols, rows, isTTY: true },
  ) as unknown as NodeJS.WriteStream
}

function makeStdin(): NodeJS.ReadStream {
  const stdin = new PassThrough() as unknown as NodeJS.ReadStream
  Object.assign(stdin, { isTTY: true, isRaw: false, setRawMode: () => {}, ref: () => {}, unref: () => {} })
  return stdin
}

function screenLines(ink: any): string[] {
  const s = ink.frontFrame.screen
  const out: string[] = []
  for (let y = 0; y < s.height; y++) {
    let line = ''
    for (let x = 0; x < s.width; x++) line += s.charPool.get(s.cells[(y * s.width + x) * 2])
    out.push(line.trimEnd())
  }
  return out
}

const settle = (ms = 250) => new Promise(r => setTimeout(r, ms))

test('/context menu advertises ←/Esc to exit and closes on ←', async () => {
  const store = createStore(getDefaultAppState())
  const stdout = makeStdout(100, 30)
  const stdin = makeStdin()
  const onDone = mock(() => {})
  const resultPromise = Promise.resolve({
    ok: false as const,
    message: 'Context report unavailable in test',
  })

  const app = renderSync(
    <AppStoreContext.Provider value={store}>
      <AlternateScreen mouseTracking={true}>
        <ContextMenuView resultPromise={resultPromise as never} onDone={onDone as never} />
      </AlternateScreen>
    </AppStoreContext.Provider>,
    { stdout, stdin, patchConsole: false, exitOnCtrlC: false },
  )
  try {
    await settle(300)
    const ink = instances.get(stdout) as any
    ink.setAltScreenActive(true, true)
    app.rerender(
      <AppStoreContext.Provider value={store}>
        <AlternateScreen mouseTracking={true}>
          <ContextMenuView resultPromise={resultPromise as never} onDone={onDone as never} />
        </AlternateScreen>
      </AppStoreContext.Provider>,
    )
    await settle(300)
    const lines = screenLines(ink)
    expect(lines.some(l => l.includes('←/Esc to exit'))).toBe(true)

    stdin.write('\x1b[D')
    await settle(250)
    expect(onDone).toHaveBeenCalledTimes(1)
  } finally {
    app.unmount()
  }
}, 15_000)

test('default Dialog inputGuide shows ←/Esc to close', async () => {
  const store = createStore(getDefaultAppState())
  const stdout = makeStdout(90, 24)
  const stdin = makeStdin()
  const onCancel = mock(() => {})
  const app = renderSync(
    <AppStoreContext.Provider value={store}>
      <Dialog title="Plain dialog" onCancel={onCancel}>
        <Text>Body text</Text>
      </Dialog>
    </AppStoreContext.Provider>,
    { stdout, stdin, patchConsole: false, exitOnCtrlC: false },
  )
  try {
    await settle(250)
    expect(screenLines(instances.get(stdout) as any).some(l => l.includes('←/Esc to close'))).toBe(true)
  } finally {
    app.unmount()
  }
}, 15_000)

test('clicking an inline Image triggers onClick to open the file', async () => {
  process.env.CLAUDIUM_TERMINAL_IMAGES = 'sixel'
  resetTerminalImageSupport()
  clearTerminalImageCache()
  clearTerminalImageRegistry()

  const dir = mkdtempSync(join(tmpdir(), 'claudium-img-click-'))
  const imgPath = join(dir, 'test.png')
  const jimp = new Jimp({ width: 16, height: 16, color: 0x3366ccff })
  writeFileSync(imgPath, await jimp.getBuffer('image/png'))

  const store = createStore(getDefaultAppState())
  const stdout = makeStdout(80, 24)
  const stdin = makeStdin()
  const onClick = mock(() => {})

  const app = renderSync(
    <AppStoreContext.Provider value={store}>
      <AlternateScreen mouseTracking={true}>
        <Image path={imgPath} cols={4} rows={2} maxRows={2} onClick={onClick} fallback={<Text>fallback</Text>} />
      </AlternateScreen>
    </AppStoreContext.Provider>,
    { stdout, stdin, patchConsole: false, exitOnCtrlC: false },
  )
  try {
    const ink = instances.get(stdout) as any
    ink.setAltScreenActive(true, true)
    let ready = false
    for (let i = 0; i < 40; i++) {
      await settle(50)
      const s = ink.frontFrame.screen
      for (let y = 0; y < s.height; y++) {
        for (let x = 0; x < s.width; x++) {
          const ch = s.charPool.get(s.cells[(y * s.width + x) * 2])
          if (ch.startsWith('\uE000')) ready = true
        }
      }
      if (ready) break
    }
    expect(ready).toBe(true)
    // Simulate a click directly on the Image's DOM onClick (what hit-test dispatches)
    expect(ink.dispatchClick(1, 0)).toBe(true)
    expect(onClick).toHaveBeenCalledTimes(1)
  } finally {
    app.unmount()
    delete process.env.CLAUDIUM_TERMINAL_IMAGES
    resetTerminalImageSupport()
  }
}, 15_000)

test('/context menu renders compact grid at top and exit hint below without huge blank gaps', async () => {
  const { ContextMenuView } = await import('./ContextMenu.js')
  const { FullscreenLayout } = await import('./FullscreenLayout.js')
  const store = createStore(getDefaultAppState())
  const stdout = makeStdout(100, 40)
  const stdin = makeStdin()

  const categories = [
    { name: 'Tools', tokens: 5000, color: 'yellow', percentage: 2 },
    { name: 'Free space', tokens: 180000, color: 'gray', percentage: 90 },
  ]
  const gridRows = Array.from({ length: 10 }, (_, i) =>
    Array.from({ length: 10 }, () => ({
      squareFullness: i < 4 ? 1 : 0,
      categoryName: i < 4 ? 'Tools' : 'Free space',
      color: i < 4 ? 'yellow' : 'gray',
    })),
  )
  const data: any = {
    maxTokens: 200000, isAutoCompactEnabled: false, apiUsage: null,
    categories, totalTokens: 8000, rawMaxTokens: 200000, percentage: 4,
    gridRows, model: 'test-model', memoryFiles: [], mcpTools: [], agents: [], skills: [],
  }
  const rp = Promise.resolve({ ok: true as const, data })

  const tree = (
    <AppStoreContext.Provider value={store}>
      <AlternateScreen mouseTracking={true}>
        <FullscreenLayout
          scrollRef={{ current: null }}
          modalScrollRef={{ current: null }}
          scrollable={<Text>bg</Text>}
          modal={<ContextMenuView resultPromise={rp} onDone={() => {}} />}
          bottom={<Text>bottom</Text>}
        />
      </AlternateScreen>
    </AppStoreContext.Provider>
  )
  const app = renderSync(tree, { stdout, stdin, patchConsole: false, exitOnCtrlC: false })
  try {
    const ink = instances.get(stdout) as any
    ink.setAltScreenActive(true, true)
    await settle(400)
    app.rerender(tree)
    await settle(400)
    const lines = screenLines(ink)
    const titleRow = lines.findIndex(l => l.includes('Context Usage'))
    const exitRow = lines.findIndex(l => l.includes('to exit'))
    expect(titleRow).toBeGreaterThanOrEqual(0)
    expect(exitRow).toBeGreaterThan(titleRow)
    // Exit hint should sit right below the content (short report is ~16 rows),
    // not pushed all the way to the bottom of the 40-row terminal.
    expect(exitRow - titleRow).toBeLessThan(25)
    // Consecutive grid rows should be adjacent (no blank row between them)
    const gridLines = lines.slice(titleRow, exitRow).filter(l => l.includes('⛁') || l.includes('⛶'))
    expect(gridLines.length).toBeGreaterThanOrEqual(10)
    const firstGridIdx = lines.findIndex(l => l.includes('⛁') || l.includes('⛶'))
    const fourthGridLine = lines[firstGridIdx + 3] ?? ''
    expect(fourthGridLine.includes('⛁') || fourthGridLine.includes('⛶')).toBe(true)
  } finally {
    app.unmount()
  }
}, 15_000)
