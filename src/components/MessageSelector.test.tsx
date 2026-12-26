import { afterEach, beforeEach, expect, test } from 'bun:test'
import { PassThrough, Writable } from 'node:stream'
import { renderSync } from '../ink/root.js'
import instances from '../ink/instances.js'
import { AppStoreContext, getDefaultAppState } from '../state/AppState.js'
import { createStore } from '../state/store.js'
import { setIsInteractive } from '../bootstrap/state.js'
import { createUserMessage } from '../utils/messages.js'
import { Box } from '../ink.js'
import { MessageSelector } from './MessageSelector.js'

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

async function renderSelector() {
  const messages = Array.from({ length: 4 }, (_, i) =>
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
