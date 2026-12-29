import { afterEach, beforeEach, expect, test } from 'bun:test'
import { PassThrough, Writable } from 'node:stream'
import React from 'react'
import { getSessionId, setIsInteractive } from '../bootstrap/state.js'
import instances from '../ink/instances.js'
import { renderSync } from '../ink/root.js'
import { clearGoal, setGoal } from '../services/goal/goalState.js'
import { AppStoreContext, getDefaultAppState } from '../state/AppState.js'
import { createStore } from '../state/store.js'
import { SpinnerWithVerb } from './Spinner.js'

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

let originalInteractive: boolean
let cleanup: (() => void) | null = null

beforeEach(() => {
  originalInteractive = false
  setIsInteractive(true)
})

afterEach(() => {
  cleanup?.()
  cleanup = null
  clearGoal()
  clearGoal(getSessionId())
  setIsInteractive(originalInteractive)
})

function makeStdout(columns = 100, rows = 30): NodeJS.WriteStream {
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

async function mountSpinner() {
  const store = createStore(getDefaultAppState())
  const stdout = makeStdout()
  const stdin = makeStdin()
  const now = Date.now()
  const app = renderSync(
    <AppStoreContext.Provider value={store}>
      <SpinnerWithVerb
        mode="responding"
        loadingStartTimeRef={{ current: now }}
        totalPausedMsRef={{ current: 0 }}
        pauseStartTimeRef={{ current: null }}
        responseLengthRef={{ current: 0 }}
        spinnerTip="Keep diffs small"
        verbose={false}
      />
    </AppStoreContext.Provider>,
    { stdout, stdin, patchConsole: false, exitOnCtrlC: false },
  )
  cleanup = () => {
    app.unmount()
    instances.delete(stdout)
  }
  await new Promise(resolve => setTimeout(resolve, 200))
  const ink = instances.get(stdout) as unknown as InkLike
  return screenLines(ink)
}

test('Plan and Tip rows share one gutter and align their text columns', async () => {
  setGoal('Implement the approved plan', {
    sessionId: getSessionId(),
    kind: 'plan',
    title: 'Ship it',
  })

  const lines = await mountSpinner()
  const planRow = lines.findIndex(line => line.includes('Plan:'))
  const tipRow = lines.findIndex(line => line.includes('Tip: Keep diffs small'))
  expect(planRow).toBeGreaterThanOrEqual(0)
  expect(tipRow).toBeGreaterThan(planRow)

  const blockLines = lines.slice(planRow, tipRow + 1)
  expect(blockLines.filter(line => line.includes('⎿')).length).toBe(1)
  expect(lines.filter(line => line.includes('⎿')).length).toBe(1)
  expect(blockLines.some(line => line.includes('Goal:'))).toBe(false)

  const planTextColumn = lines[planRow]!.indexOf('Plan:')
  const tipColumn = lines[tipRow]!.search(/\S/)
  expect(lines[planRow]!.indexOf('⎿')).toBeGreaterThanOrEqual(0)
  expect(tipColumn).toBe(planTextColumn)
})
