import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import fs from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Writable } from 'node:stream'
import stripAnsi from 'strip-ansi'
import {
  clearRegisteredHooks,
  getIsInteractive,
  registerHookCallbacks,
  setIsInteractive,
  setOriginalCwd,
} from '../bootstrap/state.js'
import { renderSync, type Instance } from '../ink/root.js'
import { AppStoreContext, getDefaultAppState } from '../state/AppState.js'
import { createStore } from '../state/store.js'
import { AssistantTextMessage } from '../components/messages/AssistantTextMessage.js'
import {
  captureHooksConfigSnapshot,
  resetHooksConfigSnapshot,
} from '../utils/hooks/hooksConfigSnapshot.js'
import { resetSettingsCache } from '../utils/settings/settingsCache.js'

const originalInteractive = getIsInteractive()
const originalCwd = process.cwd()
const originalConfigDir = process.env.CLAUDE_CONFIG_DIR
let root: string
let app: Instance | undefined

beforeEach(() => {
  root = fs.mkdtempSync(join(tmpdir(), 'claudium-message-display-view-'))
  process.env.CLAUDE_CONFIG_DIR = root
  setIsInteractive(false)
  clearRegisteredHooks()
  resetHooksConfigSnapshot()
  resetSettingsCache()
  setOriginalCwd(root)
})

afterEach(() => {
  app?.unmount()
  app = undefined
  clearRegisteredHooks()
  resetHooksConfigSnapshot()
  resetSettingsCache()
  setIsInteractive(originalInteractive)
  setOriginalCwd(originalCwd)
  if (originalConfigDir === undefined) {
    delete process.env.CLAUDE_CONFIG_DIR
  } else {
    process.env.CLAUDE_CONFIG_DIR = originalConfigDir
  }
  fs.rmSync(root, { recursive: true, force: true })
})

function registerMessageDisplay(
  callback: (...args: any[]) => Promise<unknown>,
): void {
  clearRegisteredHooks()
  resetHooksConfigSnapshot()
  registerHookCallbacks({
    MessageDisplay: [
      {
        hooks: [{ type: 'callback', callback }],
      },
    ],
  } as never)
  captureHooksConfigSnapshot()
}

function mountMessage(text: string, verbose = false) {
  const store = createStore(getDefaultAppState())
  let lastFrame = ''
  const pending: Array<PromiseWithResolvers<string>> = []
  let output = ''
  const stdout = Object.assign(
    new Writable({
      write(chunk, _encoding, done) {
        output += chunk.toString()
        done()
      },
    }),
    { columns: 80, rows: 24, isTTY: false },
  ) as NodeJS.WriteStream
  app = renderSync(
    <AppStoreContext.Provider value={store}>
      <AssistantTextMessage
        param={{ type: 'text', text }}
        addMargin={false}
        shouldShowDot={false}
        verbose={verbose}
      />
    </AppStoreContext.Provider>,
    {
      stdout,
      patchConsole: false,
      exitOnCtrlC: false,
      onFrame() {
        lastFrame = stripAnsi(output)
        output = ''
        const waiters = pending.splice(0)
        for (const waiter of waiters) waiter.resolve(lastFrame)
      },
    },
  )
  return {
    get lastFrame() {
      return lastFrame
    },
    nextFrame(): Promise<string> {
      const deferred = Promise.withResolvers<string>()
      pending.push(deferred)
      return deferred.promise
    },
  }
}

async function waitForFrameContaining(
  view: ReturnType<typeof mountMessage>,
  target: string,
  attempts = 20,
): Promise<string> {
  for (let i = 0; i < attempts; i++) {
    if (view.lastFrame.includes(target)) {
      return view.lastFrame
    }
    await view.nextFrame()
  }
  return view.lastFrame
}

describe('AssistantTextMessage MessageDisplay rendering', () => {
  test('renders the original text unchanged when no hook is configured', async () => {
    const view = mountMessage('original message body')
    const frame = await waitForFrameContaining(view, 'original message body')
    expect(frame).toContain('original message body')
  })

  test('renders hook replacement text instead of the original', async () => {
    registerMessageDisplay(async () => ({
      hookSpecificOutput: {
        hookEventName: 'MessageDisplay',
        displayContent: 'replacement display text',
      },
    }))
    const view = mountMessage('original message body')
    const frame = await waitForFrameContaining(view, 'replacement display text')
    expect(frame).toContain('replacement display text')
    expect(frame).not.toContain('original message body')
  })

  test('hides the message when a hook returns hide', async () => {
    let called = false
    const hookDone = Promise.withResolvers<void>()
    registerMessageDisplay(async () => {
      called = true
      hookDone.resolve()
      return { hide: true }
    })
    const view = mountMessage('hidden message body')
    await hookDone.promise
    // Let React commit the resolved hidden state and Ink flush any update.
    await new Promise(resolve => setTimeout(resolve, 25))
    expect(called).toBe(true)
    expect(view.lastFrame).not.toContain('hidden message body')
  })

  test('verbose mode bypasses MessageDisplay hooks', async () => {
    let called = false
    registerMessageDisplay(async () => {
      called = true
      return {
        hookSpecificOutput: {
          hookEventName: 'MessageDisplay',
          displayContent: 'should not appear',
        },
      }
    })
    const view = mountMessage('verbose original body', true)
    expect(view.lastFrame).toContain('verbose original body')
    expect(called).toBe(false)
    expect(view.lastFrame).not.toContain('should not appear')
  })
})
