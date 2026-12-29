import { beforeEach, expect, mock, test } from 'bun:test'
import { PassThrough, Writable } from 'node:stream'
import React from 'react'
import { renderSync } from '../ink/root.js'
import instances from '../ink/instances.js'
import { AlternateScreen } from '../ink/components/AlternateScreen.js'
import { AppStoreContext, getDefaultAppState } from '../state/AppState.js'
import { createStore } from '../state/store.js'
import { getMemoryFiles } from '../utils/claudemd.js'
import { resetSettingsCache } from '../utils/settings/settingsCache.js'
import { Text, useInput } from '../ink.js'
import { FullscreenLayout } from './FullscreenLayout.js'
import { StartupDialogFrame } from './StartupDialogFrame.js'
import { StartupOverlay } from './StartupOverlay.js'
import type { Notification } from '../context/notifications.js'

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

function screenLines(ink: any): string[] {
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

const settle = (ms = 200) => new Promise(r => setTimeout(r, ms))

test('StartupOverlay floats high-priority notifications above bottom and Esc dismisses without leaking', async () => {
  const store = createStore(getDefaultAppState())
  const stdout = makeStdout(100, 30)
  const stdin = makeStdin()
  const notif: Notification = {
    key: 'test-startup-warning',
    priority: 'high',
    color: 'warning',
    text: 'Settings file has invalid hooks configuration that must be fixed',
  }
  store.setState(prev => ({
    ...prev,
    notifications: { current: notif, queue: [] },
  }))

  const backgroundEsc = mock(() => {})
  function EscListener(): React.ReactNode {
    useInput((_i, key) => {
      if (key.escape) backgroundEsc()
    })
    return null
  }

  const element = (
    <AppStoreContext.Provider value={store}>
      <AlternateScreen mouseTracking={true}>
        <FullscreenLayout
          scrollRef={{ current: null }}
          scrollable={<Text>Transcript line</Text>}
          startupOverlay={<StartupOverlay />}
          bottom={<Text>Prompt input line</Text>}
        />
        <EscListener />
      </AlternateScreen>
    </AppStoreContext.Provider>
  )

  const app = renderSync(element, {
    stdout,
    stdin,
    patchConsole: false,
    exitOnCtrlC: false,
  })
  const ink = instances.get(stdout) as any
  try {
    await settle(300)
    const lines = screenLines(ink)
    expect(lines.some(l => l.includes('Notification'))).toBe(true)
    expect(lines.some(l => l.includes('Settings file has invalid hooks configuration'))).toBe(true)
    const overlayRow = lines.findIndex(l => l.includes('Settings file has invalid hooks configuration'))
    const promptRow = lines.findIndex(l => l.includes('Prompt input line'))
    expect(overlayRow).toBeGreaterThanOrEqual(0)
    expect(overlayRow).toBeLessThan(promptRow)

    stdin.write('\x1b')
    await settle(300)
    expect(backgroundEsc).not.toHaveBeenCalled()
    const after = screenLines(ink)
    expect(after.some(l => l.includes('Settings file has invalid hooks configuration'))).toBe(false)
  } finally {
    app.unmount()
  }
}, 20_000)

test('StartupDialogFrame uses alternate screen in fullscreen and inline otherwise', async () => {
  const stdout = makeStdout(80, 24)
  const writes: string[] = []
  const origWrite = stdout.write.bind(stdout)
  ;(stdout as any).write = (chunk: unknown, ...args: unknown[]) => {
    if (typeof chunk === 'string') writes.push(chunk)
    return origWrite(chunk as any, ...(args as [any]))
  }
  const stdin = makeStdin()

  const app = renderSync(
    <StartupDialogFrame>
      <Text>Trust this workspace?</Text>
    </StartupDialogFrame>,
    { stdout, stdin, patchConsole: false, exitOnCtrlC: false },
  )
  try {
    await settle(200)
    expect(writes.some(w => w.includes('[?1049h'))).toBe(true)
    app.unmount()
    await settle(100)
    expect(writes.some(w => w.includes('[?1049l'))).toBe(true)

    process.env.CLAUDE_CODE_NO_FLICKER = '0'
    writes.length = 0
    const app2 = renderSync(
      <StartupDialogFrame>
        <Text>Trust this workspace?</Text>
      </StartupDialogFrame>,
      { stdout, stdin, patchConsole: false, exitOnCtrlC: false },
    )
    try {
      await settle(150)
      expect(writes.some(w => w.includes('[?1049h'))).toBe(false)
    } finally {
      app2.unmount()
    }
  } finally {
    process.env.CLAUDE_CODE_NO_FLICKER = '1'
  }
}, 20_000)

test('Messages renders StatusNotices inline only when not fullscreen', async () => {
  const { Messages } = await import('./Messages.js')
  const longDesc = 'word '.repeat(20000) // > 15k tokens → large-agent-descriptions notice
  const agent = {
    agentType: 'test-big',
    description: longDesc,
    whenToUse: longDesc,
    tools: [],
    source: 'userSettings',
    getSystemPrompt: () => 'prompt',
  } as unknown as import('../tools/AgentTool/loadAgentsDir.js').AgentDefinition
  const agentDefinitions = { activeAgents: [agent], allAgents: [agent] }

  async function renderMessages(fullscreen: boolean): Promise<string> {
    if (fullscreen) process.env.CLAUDE_CODE_NO_FLICKER = '1'
    else process.env.CLAUDE_CODE_NO_FLICKER = '0'
    const store = createStore(getDefaultAppState())
    const stdout = makeStdout(120, 40)
    const stdin = makeStdin()
    const app = renderSync(
      <AppStoreContext.Provider value={store}>
        <Messages
          messages={[]}
          tools={[]}
          commands={[]}
          verbose={false}
          toolJSX={null}
          toolUseConfirmQueue={[]}
          inProgressToolUseIDs={new Set()}
          isMessageSelectorVisible={false}
          conversationId="test-conv"
          screen="prompt"
          streamingToolUses={[]}
          isLoading={false}
          agentDefinitions={agentDefinitions}
        />
      </AppStoreContext.Provider>,
      { stdout, stdin, patchConsole: false, exitOnCtrlC: false },
    )
    try {
      await settle(400)
      return screenLines(instances.get(stdout) as any).join('\n')
    } finally {
      app.unmount()
      process.env.CLAUDE_CODE_NO_FLICKER = '1'
    }
  }

  const inlineText = await renderMessages(false)
  expect(inlineText).toContain('Large cumulative agent descriptions')

  const fsText = await renderMessages(true)
  expect(fsText).not.toContain('Large cumulative agent descriptions')
}, 20_000)
