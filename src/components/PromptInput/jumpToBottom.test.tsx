import { afterEach, beforeEach, expect, test } from 'bun:test'
import { PassThrough, Writable } from 'node:stream'
import { renderSync } from '../../ink/root.js'
import {
  AppStoreContext,
  getDefaultAppState,
} from '../../state/AppState.js'
import { createStore } from '../../state/store.js'
import { getEmptyToolPermissionContext } from '../../Tool.js'
import PromptInput from './PromptInput.js'

;(globalThis as { MACRO?: unknown }).MACRO ??= {
  VERSION: '0.0.0-test',
  BUILD_TIME: 'test',
  PACKAGE_URL: 'test',
}

let saved: Map<string, string | undefined>

beforeEach(() => {
  saved = new Map()
  for (const key of ['CLAUDE_CODE_NO_FLICKER', 'USER_TYPE', 'NODE_ENV']) {
    saved.set(key, process.env[key])
  }
  process.env.CLAUDE_CODE_NO_FLICKER = '1'
  process.env.USER_TYPE = 'external'
  process.env.NODE_ENV = 'test'
})

afterEach(() => {
  for (const [key, value] of saved) {
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
})

function makeStdout(): NodeJS.WriteStream {
  return Object.assign(
    new Writable({
      write(_chunk, _encoding, done) {
        done()
      },
    }),
    { columns: 100, rows: 40, isTTY: true },
  ) as unknown as NodeJS.WriteStream
}

function makeStdin(): NodeJS.ReadStream {
  const stdin = new PassThrough() as unknown as NodeJS.ReadStream
  const tty = stdin as unknown as {
    isTTY?: boolean
    isRaw?: boolean
    setRawMode?: (raw: boolean) => void
    ref?: () => void
    unref?: () => void
  }
  tty.isTTY = true
  tty.isRaw = false
  tty.setRawMode = (raw: boolean) => {
    tty.isRaw = raw
  }
  tty.ref = () => {}
  tty.unref = () => {}
  return stdin
}

async function settle(ms = 60): Promise<void> {
  await new Promise(resolve => setTimeout(resolve, ms))
}

function mountPromptInput(opts: {
  input?: string
  onJumpToBottom?: () => boolean
} = {}) {
  const store = createStore(getDefaultAppState())
  const stdin = makeStdin()
  const stdout = makeStdout()
  if (opts.input !== undefined) {
    store.setState(prev => ({ ...prev }))
  }
  const element = (
    <AppStoreContext.Provider value={store}>
      <PromptInput
        debug={false}
        ideSelection={undefined}
        toolPermissionContext={getEmptyToolPermissionContext()}
        setToolPermissionContext={() => {}}
        apiKeyStatus="valid"
        commands={[]}
        agents={[]}
        isLoading={false}
        verbose={false}
        messages={[]}
        input={opts.input ?? ''}
        onInputChange={() => {}}
        mode="prompt"
        onModeChange={() => {}}
        stashedPrompt={undefined}
        setStashedPrompt={() => {}}
        onShowMessageSelector={() => {}}
        mcpClients={[]}
        pastedContents={{}}
        setPastedContents={() => {}}
        vimMode="INSERT"
        setVimMode={() => {}}
        showTasksDialog={false}
        setShowTasksDialog={() => {}}
        onExit={() => {}}
        onSubmit={async () => {}}
        isSearchingHistory={false}
        setIsSearchingHistory={() => {}}
        helpOpen={false}
        setHelpOpen={() => {}}
        onJumpToBottom={opts.onJumpToBottom}
      />
    </AppStoreContext.Provider>
  )
  const app = renderSync(element, {
    stdout,
    stdin,
    patchConsole: false,
    exitOnCtrlC: false,
  })
  return { app, stdin }
}

test('down arrow calls onJumpToBottom when prompt is empty and a pill is showing', async () => {
  let calls = 0
  const view = mountPromptInput({
    onJumpToBottom: () => {
      calls++
      return true
    },
  })
  try {
    await settle(100)
    view.stdin.write('\x1b[B') // down arrow
    await settle(100)
    expect(calls).toBe(1)
  } finally {
    view.app.unmount()
  }
}, 15_000)

test('down arrow falls through to history/footer when onJumpToBottom declines', async () => {
  let calls = 0
  const view = mountPromptInput({
    onJumpToBottom: () => {
      calls++
      return false
    },
  })
  try {
    await settle(100)
    view.stdin.write('\x1b[B')
    await settle(100)
    expect(calls).toBe(1)
  } finally {
    view.app.unmount()
  }
}, 15_000)
