import { afterEach, beforeEach, expect, test } from 'bun:test'
import chalk from 'chalk'
import React from 'react'
import { Writable } from 'node:stream'
import instances from './instances.js'
import { renderSync } from './root.js'
import Box from './components/Box.js'
import Text from './components/Text.js'
import { cellAt, type Screen } from './screen.js'

;(globalThis as { MACRO?: unknown }).MACRO ??= {
  VERSION: '0.0.0-test',
  BUILD_TIME: 'test',
  PACKAGE_URL: 'test',
}

const savedEnv = new Map<string, string | undefined>()
const chalkLevel = chalk.level

beforeEach(() => {
  chalk.level = 3
  for (const key of ['USER_TYPE', 'NODE_ENV']) {
    if (!savedEnv.has(key)) savedEnv.set(key, process.env[key])
  }
  process.env.USER_TYPE = 'external'
  process.env.NODE_ENV = 'test'
})

afterEach(() => {
  chalk.level = chalkLevel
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

test('tab-expanded spaces keep the surrounding text style (background)', async () => {
  const cols = 40
  const rows = 4
  const stdout = makeStdout(cols, rows)
  const element = (
    <Box flexDirection="column" width={cols}>
      <Box backgroundColor="rgb(70,70,70)">
        <Text>{'a\tb'}</Text>
      </Box>
    </Box>
  )
  const app = renderSync(element, {
    stdout,
    patchConsole: false,
    exitOnCtrlC: false,
  })
  try {
    await new Promise(r => setTimeout(r, 150))
    const ink = instances.get(stdout) as unknown as {
      frontFrame: { screen: Screen }
      stylePool: { get(id: number): Array<{ code: string }> }
    }
    const screen = ink.frontFrame.screen
    const hasBg = (styleId: number): boolean =>
      ink.stylePool.get(styleId).some(s => s.code.includes('48;2;70;70;70'))
    // 'a' at x=0, tab expands to the next 8-column stop (x=1..7), 'b' at x=8.
    expect(cellAt(screen, 0, 0)?.char).toBe('a')
    expect(cellAt(screen, 8, 0)?.char).toBe('b')
    for (let x = 0; x <= 8; x++) {
      const cell = cellAt(screen, x, 0)
      expect(cell).toBeDefined()
      expect(cell!.char).toBe(x === 0 ? 'a' : x === 8 ? 'b' : ' ')
      expect(hasBg(cell!.styleId)).toBe(true)
    }
  } finally {
    app.unmount()
  }
})
