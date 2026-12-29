import { afterEach, beforeEach, expect, test } from 'bun:test'
import { PassThrough, Writable } from 'node:stream'
import React from 'react'
import { randomUUID } from 'crypto'
import { renderSync } from '../../ink/root.js'
import instances from '../../ink/instances.js'
import { Box } from '../../ink.js'
import { AppStoreContext, getDefaultAppState } from '../../state/AppState.js'
import { createStore } from '../../state/store.js'
import { createSystemMessage } from '../../utils/messages.js'
import type {
  SystemFileSnapshotMessage,
  SystemMessage,
} from '../../types/message.js'
import { SystemTextMessage } from './SystemTextMessage.js'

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

async function renderSystem(
  message: SystemMessage,
  verbose = true,
): Promise<string[]> {
  const store = createStore(getDefaultAppState())
  const stdout = makeStdout()
  const stdin = makeStdin()
  const app = renderSync(
    <AppStoreContext.Provider value={store}>
      <Box flexDirection="column" width="100%">
        <SystemTextMessage
          message={message}
          addMargin={false}
          verbose={verbose}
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

test('meta file snapshot renders nothing', async () => {
  const snapshot: SystemFileSnapshotMessage = {
    type: 'system',
    subtype: 'file_snapshot',
    uuid: randomUUID(),
    timestamp: new Date().toISOString(),
    content: 'snapshot hidden marker',
    level: 'info',
    isMeta: true,
    snapshotFiles: [],
  }
  const joined = (await renderSystem(snapshot)).join('\n')
  expect(joined.trim()).toBe('')
  expect(joined).not.toContain('snapshot hidden marker')
})

test('normal system message renders its content', async () => {
  const message = createSystemMessage('visible system marker', 'warning')
  const joined = (await renderSystem(message)).join('\n')
  expect(joined).toContain('visible system marker')
})
