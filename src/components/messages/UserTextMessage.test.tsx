import { afterEach, beforeEach, expect, test } from 'bun:test'
import { PassThrough, Writable } from 'node:stream'
import React from 'react'
import { renderSync } from '../../ink/root.js'
import instances from '../../ink/instances.js'
import { Box } from '../../ink.js'
import { AppStoreContext, getDefaultAppState } from '../../state/AppState.js'
import { createStore } from '../../state/store.js'
import { NO_CONTENT_MESSAGE } from '../../constants/messages.js'
import { INTERRUPT_MESSAGE } from '../../utils/messages.js'
import { UserTextMessage } from './UserTextMessage.js'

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

async function renderTextMessage(
  props: Partial<React.ComponentProps<typeof UserTextMessage>> & {
    text: string
  },
): Promise<string[]> {
  const { text, ...rest } = props
  const store = createStore(getDefaultAppState())
  const stdout = makeStdout()
  const stdin = makeStdin()
  const app = renderSync(
    <AppStoreContext.Provider value={store}>
      <Box flexDirection="column" width="100%">
        <UserTextMessage
          addMargin={false}
          param={{ type: 'text', text }}
          verbose={false}
          {...rest}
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

const reminder = '<system-reminder>memory update</system-reminder>\n'

test('leading system-reminder is stripped before bash-stdout routing', async () => {
  const lines = await renderTextMessage({
    text: `${reminder}<bash-stdout>bash-output-marker</bash-stdout>`,
  })
  const joined = lines.join('\n')
  expect(joined).toContain('bash-output-marker')
  expect(joined).not.toContain('❯')
  expect(joined).not.toContain('system-reminder')
})

test('leading system-reminder is stripped before local-command-stdout routing', async () => {
  const lines = await renderTextMessage({
    text: `${reminder}<local-command-stdout>local-output-marker</local-command-stdout>`,
  })
  const joined = lines.join('\n')
  expect(joined).toContain('local-output-marker')
  expect(joined).not.toContain('❯')
  expect(joined).not.toContain('system-reminder')
})

test('leading system-reminder is stripped before interrupt routing', async () => {
  const lines = await renderTextMessage({
    text: `${reminder}${INTERRUPT_MESSAGE}`,
  })
  const joined = lines.join('\n')
  expect(joined).toContain('Interrupted')
  expect(joined).toContain('What should Claudium do instead?')
  expect(joined).not.toContain('system-reminder')
})

test('leading system-reminder is stripped before bash-input routing', async () => {
  const lines = await renderTextMessage({
    text: `${reminder}<bash-input>ls -la</bash-input>`,
  })
  const joined = lines.join('\n')
  expect(joined).toContain('! ls -la')
  expect(joined).not.toContain('system-reminder')
})

test('leading system-reminder is stripped before command-message routing', async () => {
  const lines = await renderTextMessage({
    text: `${reminder}<command-message>help</command-message>\n<command-args></command-args>`,
  })
  const joined = lines.join('\n')
  expect(joined).toContain('❯ /help')
  expect(joined).not.toContain('system-reminder')
})

test('plain prompt renders after stripping leading system-reminder', async () => {
  const lines = await renderTextMessage({
    text: `${reminder}hello world`,
  })
  const joined = lines.join('\n')
  expect(joined).toContain('❯ hello world')
  expect(joined).not.toContain('memory update')
})

test('reminder-only and NO_CONTENT messages render nothing', async () => {
  const reminderOnly = await renderTextMessage({
    text: reminder,
  })
  expect(reminderOnly.join('\n').trim()).toBe('')
  cleanup?.()
  cleanup = null

  const noContent = await renderTextMessage({
    text: NO_CONTENT_MESSAGE,
  })
  expect(noContent.join('\n').trim()).toBe('')
})

test('planContent renders the plan card before text routing', async () => {
  const lines = await renderTextMessage({
    text: `${reminder}<bash-stdout>should-not-render</bash-stdout>`,
    planContent: '1. Ship the fix',
  })
  const joined = lines.join('\n')
  expect(joined).toContain('Plan to implement')
  expect(joined).toContain('Ship the fix')
  expect(joined).not.toContain('should-not-render')
})

test('transcript mode keeps normal prompt routing', async () => {
  const lines = await renderTextMessage({
    text: `${reminder}transcript-prompt`,
    isTranscriptMode: true,
  })
  expect(lines.join('\n')).toContain('❯ transcript-prompt')
})

test('leading system-reminder is stripped before task-notification routing', async () => {
  const lines = await renderTextMessage({
    text: `${reminder}<task-notification><status>completed</status><summary>Job done</summary></task-notification>`,
  })
  const joined = lines.join('\n')
  expect(joined).toContain('Job done')
  expect(joined).not.toContain('❯')
  expect(joined).not.toContain('system-reminder')
})

test('leading system-reminder is stripped before mcp-resource-update routing', async () => {
  const lines = await renderTextMessage({
    text: `${reminder}<mcp-resource-update server="srv" uri="file:///tmp/a.txt">updated</mcp-resource-update>`,
  })
  const joined = lines.join('\n')
  expect(joined).toContain('srv:')
  expect(joined).toContain('a.txt')
  expect(joined).not.toContain('❯')
  expect(joined).not.toContain('system-reminder')
})

test('leading system-reminder is stripped before user-memory-input routing', async () => {
  const lines = await renderTextMessage({
    text: `${reminder}<user-memory-input>remember this</user-memory-input>`,
  })
  const joined = lines.join('\n')
  expect(joined).toContain('# remember this')
  expect(joined).not.toContain('❯')
  expect(joined).not.toContain('system-reminder')
})

test('local-command-caveat is hidden', async () => {
  const lines = await renderTextMessage({
    text: `${reminder}<local-command-caveat>caveat text</local-command-caveat>`,
  })
  expect(lines.join('\n').trim()).toBe('')
})
