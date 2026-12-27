import { afterEach, beforeEach, expect, test } from 'bun:test'
import { PassThrough, Writable } from 'node:stream'
import React from 'react'
import { renderSync } from '../../ink/root.js'
import instances from '../../ink/instances.js'
import { AlternateScreen } from '../../ink/components/AlternateScreen.js'
import { AppStoreContext, getDefaultAppState } from '../../state/AppState.js'
import { createStore } from '../../state/store.js'
import { getMemoryFiles } from '../../utils/claudemd.js'
import { resetSettingsCache } from '../../utils/settings/settingsCache.js'
import { Box, Text } from '../../ink.js'
import { Select } from './select.js'

;(globalThis as { MACRO?: unknown }).MACRO ??= {
  VERSION: '0.0.0-test',
  BUILD_TIME: 'test',
  PACKAGE_URL: 'test',
}

beforeEach(async () => {
  process.env.CLAUDE_CODE_NO_FLICKER = '1'
  process.env.USER_TYPE = 'external'
  process.env.NODE_ENV = 'test'
  resetSettingsCache()
  await getMemoryFiles()
})

type InkLike = {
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

let cleanupFns: Array<() => void> = []

afterEach(() => {
  for (const fn of cleanupFns.splice(0)) fn()
})

function makeStdout(): NodeJS.WriteStream {
  return Object.assign(
    new Writable({ write(_c: unknown, _e: unknown, done: () => void) { done() } }),
    { columns: 100, rows: 30, isTTY: true },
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

const WHEEL_DOWN = '\x1b[<65;1;1M'
const WHEEL_UP = '\x1b[<64;1;1M'

async function settle(ms = 150): Promise<void> {
  await new Promise(resolve => setTimeout(resolve, ms))
}

function mountSelect() {
  const store = createStore(getDefaultAppState())
  const stdout = makeStdout()
  const stdin = makeStdin()
  const options = Array.from({ length: 10 }, (_, i) => ({
    label: `item-${i}`,
    value: `v-${i}`,
  }))
  const element = (
    <AppStoreContext.Provider value={store}>
      <AlternateScreen mouseTracking={true}>
        <Box flexDirection="column">
          <Text>Select test</Text>
          <Select
            options={options}
            visibleOptionCount={4}
            onCancel={() => {}}
          />
        </Box>
      </AlternateScreen>
    </AppStoreContext.Provider>
  )
  const app = renderSync(element, {
    stdout,
    stdin,
    patchConsole: false,
    exitOnCtrlC: false,
  })
  cleanupFns.push(() => app.unmount())
  const ink = instances.get(stdout) as unknown as InkLike
  return {
    ink,
    rerender: () => app.rerender(element),
    send: (input: string) => stdin.write(input),
  }
}

function focusedLine(ink: InkLike): string {
  return screenLines(ink).find(l => l.includes('❯')) ?? ''
}

test('wheel moves the Select focus and clamps at the list edges', async () => {
  const view = mountSelect()
  await settle(200)
  view.ink.setAltScreenActive(true, true)
  view.rerender()
  await settle(150)

  expect(focusedLine(view.ink)).toContain('item-0')

  view.send(WHEEL_DOWN)
  await settle()
  expect(focusedLine(view.ink)).toContain('item-1')

  view.send(WHEEL_UP)
  await settle()
  expect(focusedLine(view.ink)).toContain('item-0')

  // Overshooting the top stays on the first item (no wrap-around).
  view.send(WHEEL_UP + WHEEL_UP)
  await settle()
  expect(focusedLine(view.ink)).toContain('item-0')

  // Batched wheel events in one chunk chain through the reducer.
  view.send(WHEEL_DOWN + WHEEL_DOWN + WHEEL_DOWN)
  await settle()
  expect(focusedLine(view.ink)).toContain('item-3')

  // Wheel past the bottom clamps on the last option.
  view.send(WHEEL_DOWN.repeat(10))
  await settle(250)
  expect(focusedLine(view.ink)).toContain('item-9')
  expect(focusedLine(view.ink)).not.toContain('item-0')
})

test('wheel scrolls the visible window as focus moves past the viewport', async () => {
  const view = mountSelect()
  await settle(200)
  view.ink.setAltScreenActive(true, true)
  view.rerender()
  await settle(150)

  view.send(WHEEL_DOWN.repeat(4))
  await settle(250)
  const lines = screenLines(view.ink)
  expect(focusedLine(view.ink)).toContain('item-4')
  // First visible item has shifted off item-0.
  expect(lines.some(l => l.includes('item-0'))).toBe(false)
  expect(lines.some(l => l.includes('item-1'))).toBe(true)
})
