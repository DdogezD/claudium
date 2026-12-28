import { afterEach, beforeEach, expect, test } from 'bun:test'
import React from 'react'
import { Writable } from 'node:stream'
import instances from './instances.js'
import { renderSync } from './root.js'
import Box from './components/Box.js'
import Text from './components/Text.js'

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

async function renderClippedLine(boxWidth: number): Promise<string[]> {
  const stdout = makeStdout(20, 3)
  const app = renderSync(
    <Box width={boxWidth} height={1} overflow="hidden">
      <Box marginLeft={-1} flexShrink={0} flexDirection="row">
        <Text>中文测试中文</Text>
      </Box>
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

test('left clipping through a wide char leaves a blank cell instead of shifting text', async () => {
  const lines = await renderClippedLine(12)
  expect(lines[0]).toBe(' 文测试中文')
})

test('left clipping through a wide char keeps the right clip boundary aligned', async () => {
  const lines = await renderClippedLine(10)
  expect(lines[0]).toBe(' 文测试中')
})
