import { afterEach, beforeEach, expect, mock, test } from 'bun:test'
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough, Writable } from 'node:stream'
import React from 'react'
import { renderSync } from '../ink/root.js'
import instances from '../ink/instances.js'
import type { ScrollBoxHandle } from '../ink/components/ScrollBox.js'
import { AlternateScreen } from '../ink/components/AlternateScreen.js'
import {
  getCwdState,
  getOriginalCwd,
  setCwdState,
  setOriginalCwd,
} from '../bootstrap/state.js'
import { AppStoreContext, getDefaultAppState } from '../state/AppState.js'
import { createStore } from '../state/store.js'
import { KeybindingProvider } from '../keybindings/KeybindingContext.js'
import { DEFAULT_BINDINGS } from '../keybindings/defaultBindings.js'
import { parseBindings } from '../keybindings/parser.js'
import type {
  KeybindingContextName,
  ParsedKeystroke,
} from '../keybindings/types.js'
import { getMemoryFiles } from '../utils/claudemd.js'
import { resetSettingsCache } from '../utils/settings/settingsCache.js'
import { FullscreenLayout } from './FullscreenLayout.js'
import { ApproveApiKey } from './ApproveApiKey.js'
import { AutoModeOptInDialog } from './AutoModeOptInDialog.js'
import { BypassPermissionsModeDialog } from './BypassPermissionsModeDialog.js'
import { ChannelDowngradeDialog } from './ChannelDowngradeDialog.js'
import { ClaudeMdExternalIncludesDialog } from './ClaudeMdExternalIncludesDialog.js'
import { DevChannelsDialog } from './DevChannelsDialog.js'
import { IdleReturnDialog } from './IdleReturnDialog.js'
import { InvalidSettingsDialog } from './InvalidSettingsDialog.js'
import { MCPServerApprovalDialog } from './MCPServerApprovalDialog.js'

;(globalThis as { MACRO?: unknown }).MACRO ??= {
  VERSION: '0.0.0-test',
  BUILD_TIME: 'test',
  PACKAGE_URL: 'test',
}

const ENV_KEYS = [
  'CLAUDE_CODE_NO_FLICKER',
  'USER_TYPE',
  'NODE_ENV',
  'CLAUDE_CONFIG_DIR',
] as const

const savedEnv = new Map<string, string | undefined>()
let root: string
let originalCwd: string
let originalCwdState: string

beforeEach(async () => {
  for (const key of ENV_KEYS) {
    if (!savedEnv.has(key)) savedEnv.set(key, process.env[key])
  }
  process.env.CLAUDE_CODE_NO_FLICKER = '1'
  process.env.USER_TYPE = 'external'
  process.env.NODE_ENV = 'test'
  root = mkdtempSync(join(tmpdir(), 'claudium-startup-dialogs-'))
  process.env.CLAUDE_CONFIG_DIR = join(root, 'config')
  mkdirSync(process.env.CLAUDE_CONFIG_DIR, { recursive: true })
  originalCwd = getOriginalCwd()
  originalCwdState = getCwdState()
  setOriginalCwd(root)
  setCwdState(root)
  resetSettingsCache()
  await getMemoryFiles()
})

afterEach(() => {
  setOriginalCwd(originalCwd)
  setCwdState(originalCwdState)
  resetSettingsCache()
  for (const [key, value] of savedEnv) {
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
  savedEnv.clear()
  rmSync(root, { recursive: true, force: true })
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

function mountDialog(initialNode: React.ReactNode) {
  const store = createStore(getDefaultAppState())
  const stdout = makeStdout(120, 40)
  const stdin = makeStdin()
  const scrollRef = React.createRef<ScrollBoxHandle>()
  const modalScrollRef = React.createRef<ScrollBoxHandle>()
  const bindings = parseBindings(DEFAULT_BINDINGS)
  const activeContexts = new Set<KeybindingContextName>()
  const pendingChordRef: { current: ParsedKeystroke[] | null } = {
    current: null,
  }
  const handlerRegistryRef = {
    current: new Map<
      string,
      Set<{
        action: string
        context: KeybindingContextName
        handler: () => void
      }>
    >(),
  }
  const buildElement = (node: React.ReactNode) => (
    <AppStoreContext.Provider value={store}>
      <KeybindingProvider
        bindings={bindings}
        pendingChordRef={pendingChordRef}
        pendingChord={null}
        setPendingChord={() => {}}
        activeContexts={activeContexts}
        registerActiveContext={() => {}}
        unregisterActiveContext={() => {}}
        handlerRegistryRef={handlerRegistryRef}
      >
        <AlternateScreen mouseTracking={true}>
          <FullscreenLayout
            scrollRef={scrollRef}
            modalScrollRef={modalScrollRef}
            scrollable={<></>}
            modal={node}
            bottom={<></>}
          />
        </AlternateScreen>
      </KeybindingProvider>
    </AppStoreContext.Provider>
  )
  const app = renderSync(buildElement(initialNode), {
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
    show: async () => {
      await settle(250)
      ink.setAltScreenActive(true, true)
      app.rerender(buildElement(initialNode))
      await settle(250)
    },
  }
}

function clickText(
  view: ReturnType<typeof mountDialog>,
  text: string,
): boolean {
  const lines = screenLines(view.ink)
  const row = lines.findIndex(l => l.includes(text))
  expect(row).toBeGreaterThanOrEqual(0)
  const col = lines[row]!.indexOf(text)
  return view.ink.dispatchClick(col, row)
}

test('ChannelDowngradeDialog renders hints and clickable hints match keys', async () => {
  const onChoice = mock(() => {})
  const view = mountDialog(
    <ChannelDowngradeDialog currentVersion="1.2.3" onChoice={onChoice} />,
  )
  try {
    await view.show()
    const lines = screenLines(view.ink)
    expect(lines.some(l => l.includes('Enter to confirm'))).toBe(true)
    expect(lines.some(l => l.includes('←/Esc to cancel'))).toBe(true)
    expect(lines.some(l => l.includes('←/Esc to close'))).toBe(false)
    expect(
      lines.some(l => l.includes('Enter to confirm · ←/Esc to close')),
    ).toBe(false)

    expect(clickText(view, '←/Esc to cancel')).toBe(true)
    await settle(150)
    expect(onChoice).toHaveBeenLastCalledWith('cancel')

    expect(clickText(view, 'Enter to confirm')).toBe(true)
    await settle(150)
    expect(onChoice).toHaveBeenLastCalledWith('downgrade')

    view.stdin.write('\x1b[B')
    await settle(200)
    expect(clickText(view, 'Enter to confirm')).toBe(true)
    await settle(150)
    expect(onChoice).toHaveBeenLastCalledWith('stay')
  } finally {
    view.app.unmount()
  }
}, 20_000)

test('MCPServerApprovalDialog renders cancel hint and clicking it declines the server', async () => {
  const onDone = mock(() => {})
  const view = mountDialog(
    <MCPServerApprovalDialog serverName="demo-server" onDone={onDone} />,
  )
  try {
    await view.show()
    const lines = screenLines(view.ink)
    expect(lines.some(l => l.includes('Enter to confirm'))).toBe(true)
    expect(lines.some(l => l.includes('←/Esc to cancel'))).toBe(true)
    expect(lines.some(l => l.includes('←/Esc to close'))).toBe(false)

    expect(clickText(view, '←/Esc to cancel')).toBe(true)
    await settle(150)
    expect(onDone).toHaveBeenCalledTimes(1)
    const raw = JSON.parse(
      readFileSync(join(root, '.claude', 'settings.local.json'), 'utf8'),
    )
    expect(raw.disabledMcpjsonServers).toContain('demo-server')
  } finally {
    view.app.unmount()
  }
}, 20_000)

test('ClaudeMdExternalIncludesDialog shows hints only when standalone', async () => {
  const onDone = mock(() => {})
  const standalone = mountDialog(
    <ClaudeMdExternalIncludesDialog onDone={onDone} isStandaloneDialog />,
  )
  try {
    await standalone.show()
    const lines = screenLines(standalone.ink)
    expect(lines.some(l => l.includes('Enter to confirm'))).toBe(true)
    expect(lines.some(l => l.includes('←/Esc to cancel'))).toBe(true)
    expect(clickText(standalone, '←/Esc to cancel')).toBe(true)
    await settle(150)
    expect(onDone).toHaveBeenCalledTimes(1)
  } finally {
    standalone.app.unmount()
  }

  const onEmbeddedDone = mock(() => {})
  const embedded = mountDialog(
    <ClaudeMdExternalIncludesDialog
      onDone={onEmbeddedDone}
      isStandaloneDialog={false}
      externalIncludes={[{ path: '/outside/CLAUDE.md', parent: '/outside' }]}
    />,
  )
  try {
    await embedded.show()
    const lines = screenLines(embedded.ink)
    expect(
      lines.some(l => l.includes('Allow external CLAUDE.md file imports?')),
    ).toBe(true)
    expect(lines.some(l => l.includes('Enter to confirm'))).toBe(false)
    expect(lines.some(l => l.includes('to cancel'))).toBe(false)
    expect(lines.some(l => l.includes('to close'))).toBe(false)
  } finally {
    embedded.app.unmount()
  }
}, 20_000)

test('IdleReturnDialog renders close hint and clickable hints select the focused option', async () => {
  const onDone = mock(() => {})
  const view = mountDialog(
    <IdleReturnDialog idleMinutes={10} totalInputTokens={1234} onDone={onDone} />,
  )
  try {
    await view.show()
    const lines = screenLines(view.ink)
    expect(lines.some(l => l.includes('Enter to confirm'))).toBe(true)
    expect(lines.some(l => l.includes('←/Esc to close'))).toBe(true)
    expect(lines.some(l => l.includes('←/Esc to cancel'))).toBe(false)

    expect(clickText(view, 'Enter to confirm')).toBe(true)
    await settle(150)
    expect(onDone).toHaveBeenLastCalledWith('continue')

    view.stdin.write('\x1b[B')
    await settle(200)
    expect(clickText(view, 'Enter to confirm')).toBe(true)
    await settle(150)
    expect(onDone).toHaveBeenLastCalledWith('clear')

    expect(clickText(view, '←/Esc to close')).toBe(true)
    await settle(150)
    expect(onDone).toHaveBeenLastCalledWith('dismiss')
  } finally {
    view.app.unmount()
  }
}, 20_000)

test('InvalidSettingsDialog renders exit hint and clickable hints use the selected option', async () => {
  const onContinue = mock(() => {})
  const onExit = mock(() => {})
  const view = mountDialog(
    <InvalidSettingsDialog
      settingsErrors={[
        {
          file: 'settings.json',
          path: 'model' as never,
          message: 'Invalid model',
        },
      ]}
      onContinue={onContinue}
      onExit={onExit}
    />,
  )
  try {
    await view.show()
    const lines = screenLines(view.ink)
    expect(lines.some(l => l.includes('Enter to confirm'))).toBe(true)
    expect(lines.some(l => l.includes('←/Esc to exit'))).toBe(true)
    expect(lines.some(l => l.includes('←/Esc to close'))).toBe(false)

    expect(clickText(view, '←/Esc to exit')).toBe(true)
    await settle(150)
    expect(onExit).toHaveBeenCalledTimes(1)

    view.stdin.write('\x1b[B')
    await settle(200)
    expect(clickText(view, 'Enter to confirm')).toBe(true)
    await settle(150)
    expect(onContinue).toHaveBeenCalledTimes(1)
  } finally {
    view.app.unmount()
  }
}, 20_000)

test('AutoModeOptInDialog renders cancel hint and clickable hints invoke decline and accept', async () => {
  const onAccept = mock(() => {})
  const onDecline = mock(() => {})
  const view = mountDialog(
    <AutoModeOptInDialog onAccept={onAccept} onDecline={onDecline} />,
  )
  try {
    await view.show()
    const lines = screenLines(view.ink)
    expect(lines.some(l => l.includes('Enter to confirm'))).toBe(true)
    expect(lines.some(l => l.includes('←/Esc to cancel'))).toBe(true)

    expect(clickText(view, '←/Esc to cancel')).toBe(true)
    await settle(150)
    expect(onDecline).toHaveBeenCalledTimes(1)

    expect(clickText(view, 'Enter to confirm')).toBe(true)
    await settle(150)
    expect(onAccept).toHaveBeenCalledTimes(1)
  } finally {
    view.app.unmount()
  }
}, 20_000)

test('ApproveApiKey renders cancel hint and clicking it rejects the key', async () => {
  const onDone = mock(() => {})
  const view = mountDialog(
    <ApproveApiKey customApiKeyTruncated="abc123" onDone={onDone} />,
  )
  try {
    await view.show()
    const lines = screenLines(view.ink)
    expect(lines.some(l => l.includes('Enter to confirm'))).toBe(true)
    expect(lines.some(l => l.includes('←/Esc to cancel'))).toBe(true)

    expect(clickText(view, '←/Esc to cancel')).toBe(true)
    await settle(150)
    expect(onDone).toHaveBeenCalledWith(false)
  } finally {
    view.app.unmount()
  }
}, 20_000)

test('startup warning dialogs advertise exit hints', async () => {
  const bypass = mountDialog(<BypassPermissionsModeDialog onAccept={() => {}} />)
  try {
    await bypass.show()
    const lines = screenLines(bypass.ink)
    expect(lines.some(l => l.includes('Enter to confirm'))).toBe(true)
    expect(lines.some(l => l.includes('←/Esc to exit'))).toBe(true)
    expect(lines.some(l => l.includes('←/Esc to close'))).toBe(false)
  } finally {
    bypass.app.unmount()
  }

  const dev = mountDialog(
    <DevChannelsDialog
      channels={[{ kind: 'server', name: 'dev-channel' }]}
      onAccept={() => {}}
    />,
  )
  try {
    await dev.show()
    const lines = screenLines(dev.ink)
    expect(lines.some(l => l.includes('Enter to confirm'))).toBe(true)
    expect(lines.some(l => l.includes('←/Esc to exit'))).toBe(true)
  } finally {
    dev.app.unmount()
  }
}, 20_000)
