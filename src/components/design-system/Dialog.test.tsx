import { beforeEach, expect, mock, test } from 'bun:test'
import { PassThrough, Writable } from 'node:stream'
import React from 'react'
import { renderSync } from '../../ink/root.js'
import instances from '../../ink/instances.js'
import type { ScrollBoxHandle } from '../../ink/components/ScrollBox.js'
import { AlternateScreen } from '../../ink/components/AlternateScreen.js'
import { AppStoreContext, getDefaultAppState } from '../../state/AppState.js'
import { createStore } from '../../state/store.js'
import { getMemoryFiles } from '../../utils/claudemd.js'
import { resetSettingsCache } from '../../utils/settings/settingsCache.js'
import { Box, Text } from '../../ink.js'
import { FullscreenLayout } from '../FullscreenLayout.js'
import { Dialog } from './Dialog.js'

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

function mountModalDialog(node: React.ReactNode) {
  const store = createStore(getDefaultAppState())
  const stdout = makeStdout(90, 24)
  const stdin = makeStdin()
  const scrollRef = React.createRef<ScrollBoxHandle>()
  const modalScrollRef = React.createRef<ScrollBoxHandle>()
  const element = (
    <AppStoreContext.Provider value={store}>
      <AlternateScreen mouseTracking={true}>
        <FullscreenLayout
          scrollRef={scrollRef}
          modalScrollRef={modalScrollRef}
          scrollable={<></>}
          modal={node}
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
  const ink = instances.get(stdout) as unknown as InkLike
  return { app, ink, modalScrollRef, rerender: () => app.rerender(element) }
}

test('fullscreen dialog body scrolls and keeps its hint row visible', async () => {
  const lines = Array.from({ length: 60 }, (_, i) => (
    <Text key={i}>row-{i}</Text>
  ))
  const onClose = mock(() => {})
  const view = mountModalDialog(
    <Dialog
      title="Scroll test"
      onCancel={onClose}
      hints={[
        { shortcut: 'Esc', action: 'close', kind: 'close', onClick: onClose },
      ]}
    >
      <Box flexDirection="column">{lines}</Box>
    </Dialog>,
  )
  try {
    await settle(250)
    view.ink.setAltScreenActive(true, true)
    view.rerender()
    await settle(250)

    const handle = view.modalScrollRef.current
    expect(handle).not.toBeNull()
    expect(handle!.getScrollHeight()).toBeGreaterThan(
      handle!.getViewportHeight(),
    )

    const before = screenLines(view.ink)
    expect(before.some(l => l.includes('Scroll test'))).toBe(true)
    expect(before.some(l => l.includes('Esc to close'))).toBe(true)
    expect(before.some(l => l.includes('row-0'))).toBe(true)

    handle!.scrollBy(10)
    await settle(250)
    const after = screenLines(view.ink)
    expect(after.some(l => l.includes('row-0'))).toBe(false)
    // Hint row stays pinned outside the scroll area.
    expect(after.some(l => l.includes('Esc to close'))).toBe(true)
  } finally {
    view.app.unmount()
  }
}, 20_000)

test('clicking a dialog hint runs its onClick handler', async () => {
  const onClose = mock(() => {})
  const view = mountModalDialog(
    <Dialog
      title="Click test"
      onCancel={onClose}
      hints={[
        { shortcut: 'Esc', action: 'close', kind: 'close', onClick: onClose },
      ]}
    >
      <Text>Body</Text>
    </Dialog>,
  )
  try {
    await settle(250)
    view.ink.setAltScreenActive(true, true)
    view.rerender()
    await settle(250)

    const lines = screenLines(view.ink)
    const row = lines.findIndex(l => l.includes('Esc to close'))
    expect(row).toBeGreaterThanOrEqual(0)
    const col = lines[row]!.indexOf('Esc to close')
    expect(view.ink.dispatchClick(col, row)).toBe(true)
    expect(onClose).toHaveBeenCalledTimes(1)
  } finally {
    view.app.unmount()
  }
}, 20_000)
