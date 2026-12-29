import { expect, test } from 'bun:test'
import React from 'react'
import { PassThrough, Writable } from 'node:stream'
import { renderSync } from './root.js'
import instances from './instances.js'
import { AlternateScreen } from './components/AlternateScreen.js'
import { Box, Text } from '../ink.js'

;(globalThis as { MACRO?: unknown }).MACRO ??= { VERSION: 't', BUILD_TIME: 't', PACKAGE_URL: 't' }

test('contentOnlyHit="row" hits spaces and background fills inside content rows but ignores blank spacer rows', async () => {
  const clicks: string[] = []
  const hovers: string[] = []
  const stdout = Object.assign(
    new Writable({ write(_c: unknown, _e: unknown, done: () => void) { done() } }),
    { columns: 80, rows: 24, isTTY: true },
  ) as unknown as NodeJS.WriteStream
  const stdin = new PassThrough() as unknown as NodeJS.ReadStream
  Object.assign(stdin, { isTTY: true, isRaw: false, setRawMode: () => {}, ref: () => {}, unref: () => {} })

  const app = renderSync(
    <AlternateScreen mouseTracking={true}>
      <Box flexDirection="column">
        <Box
          contentOnlyHit="row"
          flexDirection="column"
          backgroundColor="#3a3a3a"
          onClick={() => clicks.push('itemA')}
          onMouseEnter={() => hovers.push('enterA')}
        >
          <Text>{'  ⎿  Tool output     middle gap     end'}</Text>
          <Text>{'      second line'}</Text>
        </Box>
        {/* Blank separator spacer row with no content/background */}
        <Box height={1} />
        <Box
          contentOnlyHit="row"
          onClick={() => clicks.push('itemB')}
        >
          <Text>Other item</Text>
        </Box>
      </Box>
    </AlternateScreen>,
    { stdout, stdin, patchConsole: false, exitOnCtrlC: false },
  )
  try {
    const ink = instances.get(stdout) as any
    ink.setAltScreenActive(true, true)
    app.rerender(
      <AlternateScreen mouseTracking={true}>
        <Box flexDirection="column">
          <Box contentOnlyHit="row" flexDirection="column" backgroundColor="#3a3a3a" onClick={() => clicks.push('itemA')} onMouseEnter={() => hovers.push('enterA')}>
            <Text>{'  ⎿  Tool output     middle gap     end'}</Text>
            <Text>{'      second line'}</Text>
          </Box>
          <Box height={1} />
          <Box contentOnlyHit="row" onClick={() => clicks.push('itemB')}>
            <Text>Other item</Text>
          </Box>
        </Box>
      </AlternateScreen>,
    )
    await new Promise(r => setTimeout(r, 200))
    // Row 0 is itemA's first text line: click right in the middle of spaces (col 20)
    expect(ink.dispatchClick(20, 0)).toBe(true)
    expect(clicks).toEqual(['itemA'])

    // Click on the far-right gray background area of row 0 (col 70) — should still hit itemA
    expect(ink.dispatchClick(70, 0)).toBe(true)
    expect(clicks).toEqual(['itemA', 'itemA'])

    // Hover over middle spaces (col 20, row 1) fires onMouseEnter cleanly
    ink.dispatchHover(20, 1)
    expect(hovers).toEqual(['enterA'])

    // Blank spacer row (row 2) has no text/background: click does NOT trigger itemB
    expect(ink.dispatchClick(10, 2)).toBe(false)
    expect(clicks).toEqual(['itemA', 'itemA'])

    // Row 3 (itemB text) works
    expect(ink.dispatchClick(10, 3)).toBe(true)
    expect(clicks).toEqual(['itemA', 'itemA', 'itemB'])
  } finally {
    app.unmount()
  }
}, 15000)
