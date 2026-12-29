import { afterEach, beforeEach, expect, test } from 'bun:test'
import { PassThrough, Writable } from 'node:stream'
import React from 'react'
import { renderSync } from '../../ink/root.js'
import instances from '../../ink/instances.js'
import { Box } from '../../ink.js'
import { AppStoreContext, getDefaultAppState } from '../../state/AppState.js'
import { createStore } from '../../state/store.js'
import { UserAgentNotificationMessage } from './UserAgentNotificationMessage.js'

;(globalThis as { MACRO?: unknown }).MACRO ??= {
  VERSION: '0.0.0-test',
  BUILD_TIME: 'test',
  PACKAGE_URL: 'test',
}

type InkLike = {
  frontFrame: {
    screen: {
      width: number
      height: number
      cells: Int32Array
      charPool: { get(id: number): string }
    }
  }
}

let cleanup: (() => void) | null = null

beforeEach(() => {
  cleanup = null
})

afterEach(() => {
  cleanup?.()
  cleanup = null
})

function makeStdout(columns = 90, rows = 30): NodeJS.WriteStream {
  return Object.assign(
    new Writable({
      write(_chunk: unknown, _encoding: unknown, done: () => void) {
        done()
      },
    }),
    { columns, rows, isTTY: true },
  ) as unknown as NodeJS.WriteStream
}

function makeStdin(): NodeJS.ReadStream {
  return Object.assign(new PassThrough(), {
    isTTY: true,
    isRaw: false,
    setRawMode: () => {},
    ref: () => {},
    unref: () => {},
  }) as unknown as NodeJS.ReadStream
}

function screenLines(ink: InkLike): string[] {
  const screen = ink.frontFrame.screen
  const lines: string[] = []
  for (let y = 0; y < screen.height; y++) {
    let line = ''
    for (let x = 0; x < screen.width; x++) {
      line += screen.charPool.get(screen.cells[(y * screen.width + x) * 2]!)
    }
    lines.push(line.trimEnd())
  }
  return lines
}

async function renderNotification(text: string): Promise<string[]> {
  const store = createStore(getDefaultAppState())
  const stdout = makeStdout()
  const stdin = makeStdin()
  const app = renderSync(
    <AppStoreContext.Provider value={store}>
      <Box flexDirection="column" width="100%">
        <UserAgentNotificationMessage
          addMargin={false}
          param={{ type: 'text', text }}
        />
      </Box>
    </AppStoreContext.Provider>,
    { stdout, stdin, patchConsole: false, exitOnCtrlC: false },
  )
  cleanup = () => {
    app.unmount()
    instances.delete(stdout)
  }
  await Bun.sleep(120)
  return screenLines(instances.get(stdout) as unknown as InkLike)
}

test('renders the summary tag when present', async () => {
  const joined = (
    await renderNotification(
      '<task-notification><task-id>t1</task-id></task-notification><summary>Agent finished</summary><status>completed</status>',
    )
  ).join('\n')
  expect(joined).toContain('Agent finished')
})

test('falls back to tag-stripped text when summary is missing', async () => {
  const joined = (
    await renderNotification(
      '<task-notification><task-id>t1</task-id><status>failed</status></task-notification>',
    )
  ).join('\n')
  expect(joined).toContain('t1')
  expect(joined).toContain('failed')
  expect(joined.trim()).not.toBe('')
})

test('falls back to status when tags contain nothing else', async () => {
  const joined = (
    await renderNotification('<status>killed</status>')
  ).join('\n')
  expect(joined).toContain('killed')
})

test('renders a stable fallback when no tags are present', async () => {
  const joined = (await renderNotification('')).join('\n')
  expect(joined).toContain('Task notification')
})
