import { afterEach, beforeEach, expect, test } from 'bun:test'
import React from 'react'
import { Writable } from 'node:stream'
import instances from './instances.js'
import { renderSync } from './root.js'
import Box from './components/Box.js'
import Text from './components/Text.js'
import { stringWidth } from './stringWidth.js'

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

async function renderBox(width: number): Promise<string[]> {
  const stdout = makeStdout(width, 4)
  const app = renderSync(
    <Box
      width={width}
      borderStyle="round"
      borderText={{
        content: '\x1b[36m Claudium \x1b[39m',
        position: 'top',
        align: 'start',
        offset: 1,
      }}
      flexDirection="column"
    >
      <Text>x</Text>
    </Box>,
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

test.each([12, 11, 10])(
  'border title keeps its frame when the box is narrow (%d cols)',
  async width => {
    const lines = await renderBox(width)
    expect(lines[0]).toBeDefined()
    expect(stringWidth(lines[0]!)).toBe(width)
    expect(lines[0]!.startsWith('╭')).toBe(true)
    expect(lines[0]!.endsWith('╮')).toBe(true)
  },
)
