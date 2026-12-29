import { expect, test } from 'bun:test'
import React from 'react'
import { PassThrough, Writable } from 'node:stream'
import Box from './components/Box.js'
import Text from './components/Text.js'
import instances from './instances.js'
import { renderSync } from './root.js'

async function tick(): Promise<void> {
  await new Promise(resolve => setTimeout(resolve, 0))
}

test('moveSelectionFocus skips noSelect gutter columns for lineStart, lineEnd, left and right', async () => {
  const stdout = Object.assign(
    new Writable({
      write(_chunk, _encoding, done) {
        done()
      },
    }),
    { columns: 40, rows: 6, isTTY: true },
  ) as unknown as NodeJS.WriteStream
  const stdin = new PassThrough() as unknown as NodeJS.ReadStream
  Object.assign(stdin, { isTTY: false })

  function App() {
    return (
      <Box flexDirection="column">
        <Text>plain text</Text>
      </Box>
    )
  }

  const app = renderSync(<App />, {
    stdout,
    stdin,
    patchConsole: false,
    exitOnCtrlC: false,
  })
  try {
    await tick()
    // Access private Ink internals for direct selection state setup.
    const ink = instances.get(stdout) as unknown as {
      setAltScreenActive(active: boolean): void
      frontFrame: { screen: { noSelect: Uint8Array; width: number } }
      selection: {
        anchor: { col: number; row: number } | null
        focus: { col: number; row: number } | null
      }
      moveSelectionFocus(move: 'left' | 'right' | 'lineStart' | 'lineEnd'): void
    }
    ink.setAltScreenActive(true)
    await tick()

    const width = ink.frontFrame.screen.width
    const step = (move: 'left' | 'right' | 'lineStart' | 'lineEnd') => {
      // notifySelectionChange triggers onRender which swaps frontFrame;
      // re-apply the gutter mask before each move.
      const { noSelect } = ink.frontFrame.screen
      noSelect.fill(0)
      noSelect.fill(1, 0, 3)
      noSelect.fill(1, width - 4, width)
      noSelect.fill(1, 2 * width - 4, 2 * width)
      ink.moveSelectionFocus(move)
    }

    ink.selection.anchor = { col: 5, row: 0 }
    ink.selection.focus = { col: 6, row: 0 }

    step('lineStart')
    expect(ink.selection.focus).toEqual({ col: 3, row: 0 })

    // Left from col 3 on row 0: cols 2..0 are noSelect and there is no row -1,
    // so focus stays at col 3 rather than landing inside the gutter.
    step('left')
    expect(ink.selection.focus).toEqual({ col: 3, row: 0 })

    ink.selection.focus = { col: 4, row: 0 }
    step('left')
    expect(ink.selection.focus).toEqual({ col: 3, row: 0 })

    ink.selection.focus = { col: width - 5, row: 0 }
    step('right')
    expect(ink.selection.focus).toEqual({ col: 0, row: 1 })

    step('lineEnd')
    expect(ink.selection.focus).toEqual({ col: width - 5, row: 1 })
  } finally {
    app.unmount()
    app.cleanup()
  }
})
