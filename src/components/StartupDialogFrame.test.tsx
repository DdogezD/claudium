import { afterEach, beforeEach, expect, test } from 'bun:test'
import chalk from 'chalk'
import React from 'react'
import { Writable } from 'node:stream'
import instances from '../ink/instances.js'
import { renderSync } from '../ink/root.js'
import { Box, Text } from '../ink.js'
import { cellAt, type Screen } from '../ink/screen.js'
import { useTerminalSize } from '../hooks/useTerminalSize.js'
import { Divider } from './design-system/Divider.js'
import { StartupDialogFrame } from './StartupDialogFrame.js'

;(globalThis as { MACRO?: unknown }).MACRO ??= {
  VERSION: '0.0.0-test',
  BUILD_TIME: 'test',
  PACKAGE_URL: 'test',
}

const savedEnv = new Map<string, string | undefined>()
const chalkLevel = chalk.level

beforeEach(() => {
  chalk.level = 3
  for (const key of ['CLAUDE_CODE_NO_FLICKER', 'USER_TYPE', 'NODE_ENV']) {
    if (!savedEnv.has(key)) savedEnv.set(key, process.env[key])
  }
  process.env.CLAUDE_CODE_NO_FLICKER = '1'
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

type InkLike = {
  frontFrame: { screen: Screen }
  stylePool: { get(id: number): Array<{ code: string }> }
}

function FrameProbe(): React.ReactNode {
  const { columns } = useTerminalSize()
  return (
    <Box flexDirection="column">
      <Text>{`cols:${columns}`}</Text>
      <Divider />
      <Box width="100%" backgroundColor="rgb(70,70,70)">
        <Text>bg</Text>
      </Box>
    </Box>
  )
}

async function mountFrame(
  cols = 80,
  rows = 24,
): Promise<{ app: ReturnType<typeof renderSync>; ink: InkLike }> {
  const stdout = makeStdout(cols, rows)
  const app = renderSync(
    <StartupDialogFrame>
      <FrameProbe />
    </StartupDialogFrame>,
    { stdout, patchConsole: false, exitOnCtrlC: false },
  )
  await new Promise(r => setTimeout(r, 150))
  return { app, ink: instances.get(stdout) as unknown as InkLike }
}

function rowText(screen: Screen, y: number): string {
  let line = ''
  for (let x = 0; x < screen.width; x++) {
    line += cellAt(screen, x, y)!.char
  }
  return line
}

test('fullscreen frame narrows child width by the horizontal padding', async () => {
  const { app, ink } = await mountFrame()
  try {
    const screen = ink.frontFrame.screen
    const hasBg = (x: number, y: number): boolean =>
      ink.stylePool
        .get(cellAt(screen, x, y)!.styleId)
        .some(s => s.code.includes('48;2;70;70;70'))

    // Children see the content width (80 - 2*2), not the terminal width.
    expect(rowText(screen, 0).slice(2, 9)).toBe('cols:76')
    // The divider spans exactly the content box and wraps nothing onto row 2.
    expect(rowText(screen, 1).slice(2, 78)).toBe('─'.repeat(76))
    expect(rowText(screen, 2).slice(2, 4)).toBe('bg')
    // width="100%" resolves against the padded content box, not the
    // border box: the background stops at x=77, leaving the right padding
    // unshaded.
    expect(hasBg(2, 2)).toBe(true)
    expect(hasBg(77, 2)).toBe(true)
    expect(hasBg(78, 2)).toBe(false)
    expect(hasBg(79, 2)).toBe(false)
  } finally {
    app.unmount()
  }
})

test('inline frame leaves the terminal width untouched', async () => {
  process.env.CLAUDE_CODE_NO_FLICKER = '0'
  const { app, ink } = await mountFrame()
  try {
    const screen = ink.frontFrame.screen
    expect(rowText(screen, 0).slice(0, 7)).toBe('cols:80')
    expect(rowText(screen, 1).slice(0, 80)).toBe('─'.repeat(80))
  } finally {
    app.unmount()
  }
})
