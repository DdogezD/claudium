import { afterEach, beforeEach, expect, test } from 'bun:test'
import { PassThrough, Writable } from 'node:stream'
import { renderSync } from '../ink/root.js'
import instances from '../ink/instances.js'
import { AppStoreContext, getDefaultAppState } from '../state/AppState.js'
import { createStore } from '../state/store.js'
import { setIsInteractive } from '../bootstrap/state.js'
import { createUserMessage } from '../utils/messages.js'
import type { Message } from '../types/message.js'
import { Box } from '../ink.js'
import {
  MessageSelector,
  selectableUserMessagesFilter,
} from './MessageSelector.js'

let originalInteractive: boolean

beforeEach(() => {
  originalInteractive = true
  setIsInteractive(true)
})

afterEach(() => {
  setIsInteractive(originalInteractive)
})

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

function makeStdout(rows = 40): NodeJS.WriteStream {
  return Object.assign(
    new Writable({
      write(_chunk: unknown, _encoding: unknown, done: () => void) {
        done()
      },
    }),
    { columns: 90, rows, isTTY: true },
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

async function renderSelector(
  customMessages?: Message[],
) {
  const messages =
    customMessages ??
    Array.from({ length: 4 }, (_, i) =>
      createUserMessage({ content: `message ${i}` }),
    )
  const store = createStore(getDefaultAppState())
  const stdout = makeStdout()
  const stdin = makeStdin()
  const app = renderSync(
    <AppStoreContext.Provider value={store}>
      <Box flexDirection="column" width="100%">
        <MessageSelector
          messages={messages}
          onPreRestore={() => {}}
          onRestoreMessage={async () => {}}
          onRestoreCode={async () => {}}
          onSummarize={async () => {}}
          onClose={() => {}}
        />
      </Box>
    </AppStoreContext.Provider>,
    { stdout, stdin, patchConsole: false, exitOnCtrlC: false },
  )
  await Bun.sleep(150)
  const ink = instances.get(stdout) as unknown as InkLike
  return { app, ink }
}

test('current prompt row does not reserve extra blank rows', async () => {
  const { app, ink } = await renderSelector()
  try {
    const lines = screenLines(ink)
    const currentRow = lines.findIndex(line => line.includes('(current)'))
    const hintRow = lines.findIndex(line =>
      line.includes('Enter to continue'),
    )
    expect(currentRow).toBeGreaterThanOrEqual(0)
    expect(hintRow).toBeGreaterThan(currentRow)
    expect(hintRow - currentRow).toBe(2)
  } finally {
    app.unmount()
  }
})

test('message rows do not reserve an extra blank spacer row', async () => {
  // File history is on by default, but the metadata row is only rendered
  // once it has loaded. Previously every message item reserved 3 rows
  // unconditionally, leaving a blank line between each pair.
  const originalInteractive = true
  setIsInteractive(originalInteractive)
  delete process.env.CLAUDE_CODE_DISABLE_FILE_CHECKPOINTING
  const { app, ink } = await renderSelector()
  try {
    const lines = screenLines(ink)
    const first = lines.findIndex(line => line.includes('message 0'))
    const second = lines.findIndex(line => line.includes('message 1'))
    expect(first).toBeGreaterThanOrEqual(0)
    expect(second).toBeGreaterThan(first)
    // message row + code-change metadata row, no extra blank row in between.
    expect(second - first).toBe(2)
  } finally {
    app.unmount()
  }
})

test('selectableUserMessagesFilter drops non-user-authored tags and meta fields', () => {
  const excludedTags = [
    '<local-command-stdout>x</local-command-stdout>',
    '<local-command-stderr>x</local-command-stderr>',
    '<bash-stdout>x</bash-stdout>',
    '<bash-stderr>x</bash-stderr>',
    '<task-notification><task-id>1</task-id></task-notification>',
    '<teammate-message teammate_id="a">hi</teammate-message>',
    '<channel source="srv" user="u">hi</channel>',
    '<fork-boilerplate>rules</fork-boilerplate>',
    '<cross-session-message>hi</cross-session-message>',
    '<local-command-caveat>note</local-command-caveat>',
    '<user-memory-input>remember</user-memory-input>',
  ]
  for (const content of excludedTags) {
    expect(
      selectableUserMessagesFilter(
        createUserMessage({ content }),
      ),
    ).toBe(false)
  }

  // Normal prompts and slash-command markers stay selectable.
  expect(
    selectableUserMessagesFilter(createUserMessage({ content: 'plain prompt' })),
  ).toBe(true)
  expect(
    selectableUserMessagesFilter(
      createUserMessage({
        content:
          '<command-name>/compact</command-name>\n<command-message>compact</command-message>\n<command-args></command-args>',
      }),
    ),
  ).toBe(true)

  // Meta / summary / transcript-only / synthetic messages are excluded.
  expect(
    selectableUserMessagesFilter(
      createUserMessage({ content: 'secret', isMeta: true }),
    ),
  ).toBe(false)
  expect(
    selectableUserMessagesFilter(
      createUserMessage({ content: 'summary', isCompactSummary: true }),
    ),
  ).toBe(false)
  expect(
    selectableUserMessagesFilter(
      createUserMessage({
        content: 'transcript only',
        isVisibleInTranscriptOnly: true,
      }),
    ),
  ).toBe(false)
})

test('pure XML prompt shows ((empty message)) instead of raw tags', async () => {
  const messages = [
    createUserMessage({ content: 'visible prompt' }),
    createUserMessage({
      content: '<ide_opened_file>src/foo.ts</ide_opened_file>',
    }),
  ]
  const { app, ink } = await renderSelector(messages)
  try {
    const lines = screenLines(ink)
    const joined = lines.join('\n')
    expect(joined).toContain('visible prompt')
    expect(joined).toContain('((empty message))')
    expect(joined).not.toContain('ide_opened_file')
  } finally {
    app.unmount()
  }
})

test('command messages render as commands instead of ((empty message))', async () => {
  const messages = [
    createUserMessage({ content: '<bash-input>ls -la</bash-input>' }),
    createUserMessage({
      content:
        '<command-name>/compact</command-name>\n<command-message>compact</command-message>\n<command-args>focus</command-args>',
    }),
  ]
  const { app, ink } = await renderSelector(messages)
  try {
    const joined = screenLines(ink).join('\n')
    expect(joined).toContain('ls -la')
    expect(joined).toContain('/compact focus')
    expect(joined).not.toContain('((empty message))')
  } finally {
    app.unmount()
  }
})

test('non-user tag messages are excluded from the pick list', async () => {
  const messages = [
    createUserMessage({ content: 'kept prompt' }),
    createUserMessage({
      content: '<channel source="srv" user="u">hidden channel</channel>',
    }),
    createUserMessage({
      content: '<user-memory-input>hidden memory</user-memory-input>',
    }),
  ]
  const { app, ink } = await renderSelector(messages)
  try {
    const joined = screenLines(ink).join('\n')
    expect(joined).toContain('kept prompt')
    expect(joined).not.toContain('hidden channel')
    expect(joined).not.toContain('hidden memory')
  } finally {
    app.unmount()
  }
})
