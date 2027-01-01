import { expect, test } from 'bun:test'
import { PassThrough, Writable } from 'node:stream'
import React from 'react'
import { renderSync } from '../../ink/root.js'
import instances from '../../ink/instances.js'
import { AlternateScreen } from '../../ink/components/AlternateScreen.js'
import { BtwFooter } from './BtwFooter.js'

;(globalThis as { MACRO?: unknown }).MACRO ??= {
  VERSION: '0.0.0-test',
  BUILD_TIME: 'test',
  PACKAGE_URL: 'test',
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

function makeStdout(): NodeJS.WriteStream {
  return Object.assign(
    new Writable({
      write(_chunk: unknown, _encoding: unknown, done: () => void) {
        done()
      },
    }),
    { columns: 120, rows: 30, isTTY: true },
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

function mountFooter(
  scrollable: boolean,
  onDismiss: () => void,
  loading = false,
) {
  const stdout = makeStdout()
  const stdin = makeStdin()
  const element = (
    <AlternateScreen mouseTracking={true}>
      <BtwFooter
        scrollable={scrollable}
        loading={loading}
        onDismiss={onDismiss}
      />
    </AlternateScreen>
  )
  const app = renderSync(element, {
    stdout,
    stdin,
    patchConsole: false,
    exitOnCtrlC: false,
  })
  return {
    app,
    ink: instances.get(stdout) as unknown as InkLike,
    rerender: () => app.rerender(element),
  }
}

async function settle(ms = 150): Promise<void> {
  await new Promise(resolve => setTimeout(resolve, ms))
}

test('non-scrollable body shows only the clickable dismiss hint', async () => {
  let dismissed = 0
  const view = mountFooter(false, () => dismissed++)
  try {
    await settle(150)
    view.ink.setAltScreenActive(true, true)
    view.rerender()
    await settle(150)

    const lines = screenLines(view.ink)
    const row = lines.findIndex(l => l.includes('Space/Enter/Esc to dismiss'))
    expect(row).toBeGreaterThanOrEqual(0)
    expect(lines.some(l => l.includes('to scroll'))).toBe(false)

    // Clicking the hint fires the same handler as Space/Enter/Escape.
    const col = lines[row]!.indexOf('Space/Enter/Esc')
    expect(view.ink.dispatchClick(col, row)).toBe(true)
    expect(dismissed).toBe(1)
  } finally {
    view.app.unmount()
  }
}, 15_000)

test('loading footer shows only the clickable cancel hint', async () => {
  let dismissed = 0
  const view = mountFooter(false, () => dismissed++, true)
  try {
    await settle(150)
    view.ink.setAltScreenActive(true, true)
    view.rerender()
    await settle(150)

    const lines = screenLines(view.ink)
    const row = lines.findIndex(l => l.includes('Esc to cancel'))
    expect(row).toBeGreaterThanOrEqual(0)
    expect(lines.some(l => l.includes('to scroll'))).toBe(false)
    expect(lines.some(l => l.includes('to dismiss'))).toBe(false)

    const col = lines[row]!.indexOf('Esc to cancel')
    expect(view.ink.dispatchClick(col, row)).toBe(true)
    expect(dismissed).toBe(1)
  } finally {
    view.app.unmount()
  }
}, 15_000)

test('scrollable body adds the scroll hint before the dismiss hint', async () => {
  const view = mountFooter(true, () => {})
  try {
    await settle(150)
    view.ink.setAltScreenActive(true, true)
    view.rerender()
    await settle(150)

    const lines = screenLines(view.ink)
    const row = lines.findIndex(l => l.includes('to dismiss'))
    expect(row).toBeGreaterThanOrEqual(0)
    expect(lines[row]).toContain('↑/↓ to scroll')
    expect(lines[row]).toContain('Space/Enter/Esc to dismiss')
    expect(lines[row]!.indexOf('to scroll')).toBeLessThan(
      lines[row]!.indexOf('to dismiss'),
    )
  } finally {
    view.app.unmount()
  }
}, 15_000)
