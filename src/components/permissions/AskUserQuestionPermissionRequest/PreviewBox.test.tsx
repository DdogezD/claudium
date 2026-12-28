import { afterEach, beforeEach, expect, test } from 'bun:test'
import React from 'react'
import { Writable } from 'node:stream'
import instances from '../../../ink/instances.js'
import { renderSync } from '../../../ink/root.js'
import { stringWidth } from '../../../ink/stringWidth.js'
import { AppStoreContext, getDefaultAppState } from '../../../state/AppState.js'
import { createStore } from '../../../state/store.js'
import { PreviewBox } from './PreviewBox.js'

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

const savedEnv = new Map<string, string | undefined>()

beforeEach(() => {
  for (const key of ['USER_TYPE', 'NODE_ENV']) {
    if (!savedEnv.has(key)) savedEnv.set(key, process.env[key])
  }
  process.env.USER_TYPE = 'external'
  process.env.NODE_ENV = 'test'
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
    new Writable({
      write(_chunk, _encoding, done) {
        done()
      },
    }),
    { columns: cols, rows, isTTY: true },
  ) as unknown as NodeJS.WriteStream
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

async function mountPreviewBox(maxWidth: number): Promise<string[]> {
  const base = getDefaultAppState()
  const store = createStore({
    ...base,
    settings: { ...base.settings, syntaxHighlightingDisabled: true },
  })
  const stdout = makeStdout(40, 20)
  const app = renderSync(
    <AppStoreContext.Provider value={store}>
      <PreviewBox
        content="中文测试中文测试中文测试中文测试"
        maxWidth={maxWidth}
      />
    </AppStoreContext.Provider>,
    { stdout, patchConsole: false, exitOnCtrlC: false },
  )
  await new Promise(resolve => setTimeout(resolve, 50))
  const ink = instances.get(stdout) as unknown as InkLike
  try {
    return screenLines(ink)
  } finally {
    app.unmount()
  }
}

test.each([23, 25, 21])(
  'truncating a CJK line at an odd inner width keeps the right border aligned (maxWidth %d)',
  async maxWidth => {
    const lines = (await mountPreviewBox(maxWidth)).filter(
      line => line.length > 0,
    )
    expect(lines.length).toBeGreaterThan(2)
    for (const line of lines) {
      expect(stringWidth(line)).toBe(maxWidth)
    }
    expect(lines[0]!.startsWith('┌')).toBe(true)
    expect(lines[0]!.endsWith('┐')).toBe(true)
    expect(lines.at(-1)!.endsWith('┘')).toBe(true)
  },
)
