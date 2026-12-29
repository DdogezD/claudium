import { afterEach, beforeEach, expect, test } from 'bun:test'
import { PassThrough, Writable } from 'node:stream'
import React from 'react'
import { renderSync } from '../../ink/root.js'
import instances from '../../ink/instances.js'
import { Box } from '../../ink.js'
import { AppStoreContext, getDefaultAppState } from '../../state/AppState.js'
import { createStore } from '../../state/store.js'
import type { Attachment } from '../../utils/attachments.js'
import { AttachmentMessage } from './AttachmentMessage.js'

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

async function renderAttachment(attachment: Attachment): Promise<string[]> {
  const store = createStore(getDefaultAppState())
  const stdout = makeStdout()
  const stdin = makeStdin()
  const app = renderSync(
    <AppStoreContext.Provider value={store}>
      <Box flexDirection="column" width="100%">
        <AttachmentMessage
          attachment={attachment}
          addMargin={false}
          verbose={false}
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

function queued(
  overrides: Record<string, unknown>,
): Attachment {
  return {
    type: 'queued_command',
    prompt: 'queued text',
    commandMode: 'prompt',
    ...overrides,
  } as Attachment
}

test('human queued_command renders as a user prompt bubble', async () => {
  const lines = await renderAttachment(queued({ prompt: 'mid-turn human' }))
  const joined = lines.join('\n')
  expect(joined).toContain('❯ mid-turn human')
})

test('channel queued_command renders as a channel message', async () => {
  const lines = await renderAttachment(
    queued({
      prompt:
        '<channel source="plugin:slack-channel:slack" user="alice">ping from slack</channel>',
      origin: { kind: 'channel', server: 'plugin:slack-channel:slack' },
      isMeta: true,
    }),
  )
  const joined = lines.join('\n')
  expect(joined).toContain('slack · alice: ping from slack')
  expect(joined).not.toContain('❯')
})

test('coordinator queued_command renders nothing', async () => {
  const lines = await renderAttachment(
    queued({
      prompt: 'coordinator directive',
      origin: { kind: 'coordinator' },
      isMeta: true,
    }),
  )
  expect(lines.join('\n').trim()).toBe('')
})

test('task-notification queued_command renders nothing', async () => {
  const byMode = await renderAttachment(
    queued({
      prompt: 'task finished',
      commandMode: 'task-notification',
    }),
  )
  expect(byMode.join('\n').trim()).toBe('')
  cleanup?.()
  cleanup = null

  const byOrigin = await renderAttachment(
    queued({
      prompt: 'task finished',
      origin: { kind: 'task-notification' },
    }),
  )
  expect(byOrigin.join('\n').trim()).toBe('')
})

test('meta queued_command and non-prompt command modes render nothing', async () => {
  const meta = await renderAttachment(
    queued({ prompt: 'system note', isMeta: true }),
  )
  expect(meta.join('\n').trim()).toBe('')
  cleanup?.()
  cleanup = null

  const otherMode = await renderAttachment(
    queued({ prompt: 'agent note', commandMode: 'agent' }),
  )
  expect(otherMode.join('\n').trim()).toBe('')
})

test('human queued_command renders pasted image chips', async () => {
  const lines = await renderAttachment(
    queued({ prompt: 'see image', imagePasteIds: [7] }),
  )
  const joined = lines.join('\n')
  expect(joined).toContain('❯ see image')
  expect(joined).toContain('[Image #7]')
})
