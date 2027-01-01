import { afterEach, beforeEach, expect, mock, test } from 'bun:test'
import { PassThrough, Writable } from 'node:stream'
import { renderSync } from '../../ink/root.js'
import instances from '../../ink/instances.js'
import { AlternateScreen } from '../../ink/components/AlternateScreen.js'
import { Text } from '../../ink.js'
import { resetSettingsCache } from '../../utils/settings/settingsCache.js'
import { FuzzyPicker } from './FuzzyPicker.js'

;(globalThis as { MACRO?: unknown }).MACRO ??= {
  VERSION: '0.0.0-test',
  BUILD_TIME: 'test',
  PACKAGE_URL: 'test',
}

const savedEnv = new Map<string, string | undefined>()

beforeEach(() => {
  for (const key of ['CLAUDE_CODE_NO_FLICKER', 'USER_TYPE', 'NODE_ENV']) {
    if (!savedEnv.has(key)) savedEnv.set(key, process.env[key])
  }
  process.env.CLAUDE_CODE_NO_FLICKER = '1'
  process.env.USER_TYPE = 'external'
  process.env.NODE_ENV = 'test'
  resetSettingsCache()
})

afterEach(() => {
  for (const [key, value] of savedEnv) {
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
  savedEnv.clear()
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

type InkLike = {
  dispatchClick(col: number, row: number): boolean
  setAltScreenActive(active: boolean, mouseTracking?: boolean): void
  frontFrame: {
    screen: {
      width: number
      height: number
      cells: Int32Array
      charPool: { get(id: number): string }
    }
  }
}

function screenLines(ink: InkLike): string[] {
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

async function settle(ms = 200): Promise<void> {
  await new Promise(resolve => setTimeout(resolve, ms))
}

function mountPicker({ columns }: { columns: number }) {
  const items = ['alpha', 'beta', 'gamma']
  const onSelect = mock(() => {})
  const onCancel = mock(() => {})
  const onMention = mock(() => {})
  const onInsertPath = mock(() => {})
  const stdout = makeStdout(columns, 30)
  const stdin = makeStdin()
  const render = () => (
    <AlternateScreen mouseTracking={true}>
      <FuzzyPicker
        title="Picker"
        items={items}
        getKey={item => item}
        renderItem={item => <Text>{item}</Text>}
        onQueryChange={() => {}}
        onSelect={onSelect}
        onTab={{ action: 'mention', handler: onMention }}
        onShiftTab={{ action: 'insert path', handler: onInsertPath }}
        onCancel={onCancel}
        selectAction="open in editor"
      />
    </AlternateScreen>
  )
  const app = renderSync(render(), {
    stdout,
    stdin,
    patchConsole: false,
    exitOnCtrlC: false,
  })
  const ink = instances.get(stdout) as unknown as InkLike
  return {
    app,
    ink,
    stdin,
    onSelect,
    onCancel,
    onMention,
    onInsertPath,
    activate() {
      ink.setAltScreenActive(true, true)
      app.rerender(render())
    },
  }
}

function clickText(ink: InkLike, text: string): boolean {
  const lines = screenLines(ink)
  const row = lines.findIndex(l => l.includes(text))
  expect(row).toBeGreaterThanOrEqual(0)
  const col = lines[row]!.indexOf(text)
  return ink.dispatchClick(col, row)
}

test('renders full-width hint labels on one row', async () => {
  const view = mountPicker({ columns: 160 })
  try {
    view.activate()
    await settle()
    const lines = screenLines(view.ink)
    const row = lines.findIndex(l => l.includes('Esc to cancel'))
    expect(row).toBeGreaterThanOrEqual(0)
    const line = lines[row]!
    expect(line).toContain('↑/↓ to navigate')
    expect(line).toContain('Enter to open in editor')
    expect(line).toContain('Tab to mention')
    expect(line).toContain('shift+tab to insert path')
    expect(line).toContain('Esc to cancel')
  } finally {
    view.app.unmount()
  }
}, 20_000)

test('compact width shortens labels and drops shift+tab', async () => {
  const view = mountPicker({ columns: 90 })
  try {
    view.activate()
    await settle()
    const text = screenLines(view.ink).join('\n')
    expect(text).toContain('↑/↓ to nav')
    expect(text).toContain('Enter to open')
    expect(text).toContain('Tab to mention')
    expect(text).toContain('Esc to cancel')
    expect(text).not.toContain('shift+tab')
    expect(text).not.toContain('open in editor')
    expect(text).not.toContain('to navigate')
  } finally {
    view.app.unmount()
  }
}, 20_000)

test('clicking the Enter hint selects the focused item', async () => {
  const view = mountPicker({ columns: 160 })
  try {
    view.activate()
    await settle()
    expect(clickText(view.ink, 'Enter to open in editor')).toBe(true)
    expect(view.onSelect).toHaveBeenCalledTimes(1)
    expect(view.onSelect).toHaveBeenCalledWith('alpha')
    expect(view.onCancel).not.toHaveBeenCalled()
  } finally {
    view.app.unmount()
  }
}, 20_000)

test('clicking the Tab and shift+tab hints run their handlers on the focused item', async () => {
  const view = mountPicker({ columns: 160 })
  try {
    view.activate()
    await settle()
    expect(clickText(view.ink, 'Tab to mention')).toBe(true)
    expect(view.onMention).toHaveBeenCalledTimes(1)
    expect(view.onMention).toHaveBeenCalledWith('alpha')
    expect(clickText(view.ink, 'shift+tab to insert path')).toBe(true)
    expect(view.onInsertPath).toHaveBeenCalledTimes(1)
    expect(view.onInsertPath).toHaveBeenCalledWith('alpha')
    expect(view.onSelect).not.toHaveBeenCalled()
  } finally {
    view.app.unmount()
  }
}, 20_000)

test('clicking the Esc hint cancels', async () => {
  const view = mountPicker({ columns: 160 })
  try {
    view.activate()
    await settle()
    expect(clickText(view.ink, 'Esc to cancel')).toBe(true)
    expect(view.onCancel).toHaveBeenCalledTimes(1)
    expect(view.onSelect).not.toHaveBeenCalled()
  } finally {
    view.app.unmount()
  }
}, 20_000)

test('arrow keys still move focus and Enter selects the second item', async () => {
  const view = mountPicker({ columns: 160 })
  try {
    view.activate()
    await settle()
    view.stdin.write('\x1b[B')
    await settle(150)
    view.stdin.write('\r')
    await settle(150)
    expect(view.onSelect).toHaveBeenCalledTimes(1)
    expect(view.onSelect).toHaveBeenCalledWith('beta')
  } finally {
    view.app.unmount()
  }
}, 20_000)
