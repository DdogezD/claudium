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
import { KeybindingProvider } from '../../keybindings/KeybindingContext.js'
import { DEFAULT_BINDINGS } from '../../keybindings/defaultBindings.js'
import { parseBindings } from '../../keybindings/parser.js'
import { useClaimKey } from '../../keybindings/keyOccupancy.js'
import type { KeybindingContextName } from '../../keybindings/types.js'
import { Dialog } from './Dialog.js'
import { backHint, closeHint } from './DialogHints.js'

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

function mountModalDialog(initialNode: React.ReactNode) {
  let currentNode = initialNode
  const store = createStore(getDefaultAppState())
  const stdout = makeStdout(90, 24)
  const stdin = makeStdin()
  const scrollRef = React.createRef<ScrollBoxHandle>()
  const modalScrollRef = React.createRef<ScrollBoxHandle>()
  const buildElement = (node: React.ReactNode) => (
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
  const app = renderSync(buildElement(currentNode), {
    stdout,
    stdin,
    patchConsole: false,
    exitOnCtrlC: false,
  })
  const ink = instances.get(stdout) as unknown as InkLike
  return {
    app,
    ink,
    stdin,
    modalScrollRef,
    rerender: (nextNode?: React.ReactNode) => {
      if (nextNode !== undefined) currentNode = nextNode
      app.rerender(buildElement(currentNode))
    },
  }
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
    expect(before.some(l => l.includes('↑/↓ to scroll'))).toBe(true)
    expect(before.some(l => l.includes('Esc to close'))).toBe(true)
    expect(before.some(l => l.includes('row-0'))).toBe(true)

    // Arrow keys scroll the dialog body by one row when nothing else
    // consumes them.
    view.stdin.write('\x1b[B')
    await settle(200)
    view.stdin.write('\x1b[B')
    await settle(200)
    expect(handle!.getScrollTop()).toBe(2)
    view.stdin.write('\x1b[A')
    await settle(200)
    expect(handle!.getScrollTop()).toBe(1)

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

test('short dialog body does not advertise scrolling', async () => {
  const onClose = mock(() => {})
  const view = mountModalDialog(
    <Dialog
      title="Short test"
      onCancel={onClose}
      hints={[
        { shortcut: 'Esc', action: 'close', kind: 'close', onClick: onClose },
      ]}
    >
      <Text>tiny body</Text>
    </Dialog>,
  )
  try {
    await settle(250)
    view.ink.setAltScreenActive(true, true)
    view.rerender()
    await settle(250)
    const lines = screenLines(view.ink)
    expect(lines.some(l => l.includes('Short test'))).toBe(true)
    expect(lines.some(l => l.includes('to scroll'))).toBe(false)
  } finally {
    view.app.unmount()
  }
}, 20_000)

test('arrow scroll yields to a focused DOM key handler in the dialog body', async () => {
  let presses = 0
  function Body(): React.ReactNode {
    return (
      <Box
        flexDirection="column"
        tabIndex={0}
        autoFocus
        onKeyDown={e => {
          if (e.key === 'down') {
            e.preventDefault()
            presses++
          }
        }}
      >
        {Array.from({ length: 60 }, (_, i) => (
          <Text key={i}>row-{i}</Text>
        ))}
      </Box>
    )
  }
  const onClose = mock(() => {})
  const view = mountModalDialog(
    <Dialog
      title="Keyed test"
      onCancel={onClose}
      hints={[
        { shortcut: 'Esc', action: 'close', kind: 'close', onClick: onClose },
      ]}
    >
      <Body />
    </Dialog>,
  )
  try {
    await settle(250)
    view.ink.setAltScreenActive(true, true)
    view.rerender()
    await settle(250)
    const handle = view.modalScrollRef.current
    expect(handle).not.toBeNull()
    expect(handle!.getScrollHeight()).toBeGreaterThan(handle!.getViewportHeight())

    view.stdin.write('\x1b[B')
    await settle(200)
    expect(presses).toBe(1)
    expect(handle!.getScrollTop()).toBe(0)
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

function LeftClaim({ active }: { active: boolean }): React.ReactNode {
  useClaimKey('left', active)
  return null
}

test('back hints read ←/Esc when ← is free and only Esc when ← is occupied', async () => {
  const onBack = mock(() => {})
  const onClose = mock(() => {})

  function renderDialog(leftOccupied: boolean) {
    return (
      <>
        <LeftClaim active={leftOccupied} />
        <Dialog
          title="Back hint"
          onCancel={onClose}
          onBack={onBack}
          hints={[
            { shortcut: 'Enter', action: 'select', kind: 'action' },
            backHint({ onClick: onBack }),
            closeHint({ onClick: onClose }),
          ]}
        >
          <Text>Body</Text>
        </Dialog>
      </>
    )
  }

  const view = mountModalDialog(renderDialog(false))
  try {
    await settle(300)
    let lines = screenLines(view.ink)
    expect(lines.some(l => l.includes('←/Esc to go back'))).toBe(true)
    expect(lines.some(l => l.includes('q to close'))).toBe(true)

    // ← triggers back once (not close, and not twice).
    view.stdin.write('\x1b[D')
    await settle(200)
    expect(onBack).toHaveBeenCalledTimes(1)
    expect(onClose).not.toHaveBeenCalled()

    // q triggers close once.
    view.stdin.write('q')
    await settle(200)
    expect(onClose).toHaveBeenCalledTimes(1)

    // When ← is claimed, hint degrades to Esc only and ← does nothing.
    view.rerender(renderDialog(true))
    await settle(300)
    lines = screenLines(view.ink)
    expect(lines.some(l => l.includes('←/Esc'))).toBe(false)
    expect(lines.some(l => l.includes('Esc to go back'))).toBe(true)
    view.stdin.write('\x1b[D')
    await settle(200)
    expect(onBack).toHaveBeenCalledTimes(1)
  } finally {
    view.app.unmount()
  }
}, 20_000)

test('back hint resolves occupancy from active keybinding contexts', async () => {
  const handlerRegistryRef = {
    current: new Map<
      string,
      Set<{ action: string; context: KeybindingContextName; handler: () => void }>
    >(),
  }
  const activeContexts = new Set<KeybindingContextName>(['Tabs'])

  function renderModal() {
    return (
      <KeybindingProvider
        bindings={parseBindings(DEFAULT_BINDINGS)}
        pendingChordRef={{ current: null }}
        pendingChord={null}
        setPendingChord={() => {}}
        activeContexts={activeContexts}
        registerActiveContext={() => {}}
        unregisterActiveContext={() => {}}
        handlerRegistryRef={handlerRegistryRef}
      >
        <Dialog
          title="Tabs context"
          onCancel={() => {}}
          hints={[backHint()]}
        >
          <Text>Body</Text>
        </Dialog>
      </KeybindingProvider>
    )
  }

  const view = mountModalDialog(renderModal())
  try {
    await settle(300)
    expect(screenLines(view.ink).some(l => l.includes('Esc to go back'))).toBe(true)
    expect(screenLines(view.ink).some(l => l.includes('←/Esc'))).toBe(false)
  } finally {
    view.app.unmount()
  }
}, 20_000)

test('dialog scroll hint appears when content grows past the viewport', async () => {
  const onClose = mock(() => {})
  const render = (rows: number) => (
    <Dialog
      title="Grow test"
      onCancel={onClose}
      hints={[
        { shortcut: 'Esc', action: 'close', kind: 'close', onClick: onClose },
      ]}
    >
      <Box flexDirection="column">
        {Array.from({ length: rows }, (_, i) => (
          <Text key={i}>row-{i}</Text>
        ))}
      </Box>
    </Dialog>
  )
  const view = mountModalDialog(render(2))
  try {
    await settle(250)
    view.ink.setAltScreenActive(true, true)
    view.rerender(render(2))
    await settle(250)
    expect(screenLines(view.ink).some(l => l.includes('to scroll'))).toBe(false)

    view.rerender(render(60))
    await settle(300)
    expect(screenLines(view.ink).some(l => l.includes('↑/↓ to scroll'))).toBe(
      true,
    )
  } finally {
    view.app.unmount()
  }
}, 20_000)
