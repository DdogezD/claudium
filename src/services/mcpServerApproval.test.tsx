import { afterEach, beforeEach, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough, Writable } from 'node:stream'
import React from 'react'
import { getIsInteractive, setIsInteractive } from '../bootstrap/state.js'
import { MCPServerApprovalDialog } from '../components/MCPServerApprovalDialog.js'
import { MCPServerMultiselectDialog } from '../components/MCPServerMultiselectDialog.js'
import { StartupDialogFrame } from '../components/StartupDialogFrame.js'
import { renderSync } from '../ink/root.js'
import { KeybindingSetup } from '../keybindings/KeybindingProviderSetup.js'
import { AppStateProvider } from '../state/AppState.js'
import { enableConfigs } from '../utils/config.js'
import { runWithCwdOverride } from '../utils/cwd.js'
import { resetSettingsCache } from '../utils/settings/settingsCache.js'
import { handleMcpjsonServerApprovals } from './mcpServerApproval.js'

;(globalThis as { MACRO?: unknown }).MACRO ??= {
  VERSION: '0.0.0-test',
  BUILD_TIME: 'test',
  PACKAGE_URL: 'test',
}

let tempRoot: string
let projectDir: string
let savedEnv: Record<string, string | undefined>
let savedIsInteractive: boolean

beforeEach(() => {
  tempRoot = mkdtempSync(join(tmpdir(), 'claudium-mcp-approval-'))
  projectDir = join(tempRoot, 'project')
  mkdirSync(projectDir)
  mkdirSync(join(tempRoot, 'config'))
  savedEnv = {}
  for (const key of [
    'CLAUDE_CODE_NO_FLICKER',
    'USER_TYPE',
    'NODE_ENV',
    'CLAUDE_CONFIG_DIR',
  ]) {
    savedEnv[key] = process.env[key]
  }
  process.env.CLAUDE_CONFIG_DIR = join(tempRoot, 'config')
  process.env.CLAUDE_CODE_NO_FLICKER = '1'
  process.env.USER_TYPE = 'external'
  process.env.NODE_ENV = 'test'
  savedIsInteractive = getIsInteractive()
  setIsInteractive(true)
  enableConfigs()
  resetSettingsCache()
})

afterEach(() => {
  setIsInteractive(savedIsInteractive)
  for (const [key, value] of Object.entries(savedEnv)) {
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
  rmSync(tempRoot, { recursive: true, force: true })
})

function writeProjectServers(serverNames: string[]): void {
  const mcpServers: Record<string, { command: string }> = {}
  for (const name of serverNames) {
    mcpServers[name] = { command: 'echo' }
  }
  writeFileSync(
    join(projectDir, '.mcp.json'),
    JSON.stringify({ mcpServers }),
  )
  resetSettingsCache()
}

function startApprovalHandler(): {
  rendered: React.ReactNode[]
  done: Promise<void>
} {
  const rendered: React.ReactNode[] = []
  const root = {
    render: (node: React.ReactNode) => {
      rendered.push(node)
    },
    unmount: () => {},
    waitUntilExit: async () => {},
  }
  const done = runWithCwdOverride(projectDir, () =>
    handleMcpjsonServerApprovals(root),
  )
  return { rendered, done }
}

function propsOf(element: React.ReactNode): Record<string, any> {
  return (element as React.ReactElement<Record<string, any>>).props
}

function dialogOf(tree: React.ReactElement): React.ReactElement {
  expect(tree.type).toBe(StartupDialogFrame)
  const appStateProvider = propsOf(tree).children as React.ReactElement
  expect(appStateProvider.type).toBe(AppStateProvider)
  const keybindingSetup = propsOf(appStateProvider).children as React.ReactElement
  expect(keybindingSetup.type).toBe(KeybindingSetup)
  return propsOf(keybindingSetup).children as React.ReactElement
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

function collectWrites(stdout: NodeJS.WriteStream): string[] {
  const writes: string[] = []
  const origWrite = stdout.write.bind(stdout)
  ;(stdout as any).write = (chunk: unknown, ...args: unknown[]) => {
    if (typeof chunk === 'string') writes.push(chunk)
    return origWrite(chunk as any, ...(args as [any]))
  }
  return writes
}

const settle = (ms = 200) => new Promise(resolve => setTimeout(resolve, ms))

test('single pending server dialog is wrapped in StartupDialogFrame around providers', async () => {
  writeProjectServers(['alpha'])
  const { rendered, done } = startApprovalHandler()

  expect(rendered).toHaveLength(1)
  const dialog = dialogOf(rendered[0] as React.ReactElement)
  expect(dialog.type).toBe(MCPServerApprovalDialog)
  expect(propsOf(dialog).serverName).toBe('alpha')
  expect(typeof propsOf(dialog).onDone).toBe('function')

  propsOf(dialog).onDone()
  await done
})

test('multiple pending servers dialog is wrapped in StartupDialogFrame around providers', async () => {
  writeProjectServers(['alpha', 'beta'])
  const { rendered, done } = startApprovalHandler()

  expect(rendered).toHaveLength(1)
  const dialog = dialogOf(rendered[0] as React.ReactElement)
  expect(dialog.type).toBe(MCPServerMultiselectDialog)
  expect([...propsOf(dialog).serverNames].sort()).toEqual(['alpha', 'beta'])
  expect(typeof propsOf(dialog).onDone).toBe('function')

  propsOf(dialog).onDone()
  await done
})

test('pending server approvals render via AlternateScreen when fullscreen is enabled', async () => {
  for (const serverNames of [['alpha'], ['alpha', 'beta']]) {
    writeProjectServers(serverNames)
    const { rendered, done } = startApprovalHandler()
    expect(rendered).toHaveLength(1)
    const tree = rendered[0] as React.ReactElement
    const dialog = dialogOf(tree)

    const stdout = makeStdout()
    const writes = collectWrites(stdout)
    const stdin = makeStdin()
    const app = renderSync(tree, {
      stdout,
      stdin,
      patchConsole: false,
      exitOnCtrlC: false,
    })
    try {
      await settle(200)
      expect(writes.some(w => w.includes('[?1049h'))).toBe(true)
    } finally {
      app.unmount()
      app.cleanup()
    }
    await settle(100)
    expect(writes.some(w => w.includes('[?1049l'))).toBe(true)

    propsOf(dialog).onDone()
    await done
  }
}, 20_000)
