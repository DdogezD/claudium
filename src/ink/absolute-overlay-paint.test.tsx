import { afterEach, beforeEach, expect, test } from 'bun:test'
import chalk from 'chalk'
import React from 'react'
import { Writable } from 'node:stream'
import Box from './components/Box.js'
import Text from './components/Text.js'
import { AlternateScreen } from './components/AlternateScreen.js'
import { createNode, markDirty, setStyle } from './dom.js'
import instances from './instances.js'
import reconciler from './reconciler.js'
import { renderSync } from './root.js'
import { cellAt, CellWidth } from './screen.js'

const chalkLevel = chalk.level
beforeEach(() => {
  chalk.level = 3
})
afterEach(() => {
  chalk.level = chalkLevel
})

async function settle(): Promise<void> {
  await new Promise(resolve => setTimeout(resolve, 0))
  await new Promise(resolve => setTimeout(resolve, 100))
}

function setStateSync(setter: () => void): void {
  reconciler.flushSyncFromReconciler(setter)
}

test('markDirty on an absolute node marks itself dirty', () => {
  const node = createNode('ink-box')
  setStyle(node as never, { position: 'absolute', width: 5, height: 1 })
  markDirty(node as never)
  expect(node.dirty).toBe(true)
})

test('shrinking the pill repaints the cells it previously covered', async () => {
  let setLabel: (s: string) => void = () => {}
  const bg = 'rgb(200,200,200)'
  function App() {
    const [label, set] = React.useState('Jump to bottom')
    setLabel = set
    return (
      <AlternateScreen>
        <Box width={20} height={3} flexDirection="column">
          <Box flexGrow={1} flexDirection="column">
            <Text>中文中文中文中文中文</Text>
            <Text>中文中文中文中文中文</Text>
          </Box>
          <Box position="absolute" bottom={0} alignSelf="center">
            <Box>
              <Text backgroundColor={bg}> {label} </Text>
            </Box>
          </Box>
        </Box>
      </AlternateScreen>
    )
  }

  const stdout = Object.assign(
    new Writable({
      write(_chunk, _encoding, done) {
        done()
      },
    }),
    { columns: 20, rows: 3, isTTY: true },
  ) as unknown as NodeJS.WriteStream

  const app = renderSync(<App />, {
    stdout,
    patchConsole: false,
    exitOnCtrlC: false,
  })
  try {
    await settle()
    const ink = instances.get(stdout) as unknown as {
      frontFrame: { screen: Parameters<typeof cellAt>[0] }
      stylePool: { get: (id: number) => Array<{ code: string }> }
    }
    const hasBg = (x: number, y: number): boolean => {
      const cell = cellAt(ink.frontFrame.screen, x, y)
      if (!cell) return false
      return ink.stylePool
        .get(cell.styleId)
        .some(style => style.code.includes('48'))
    }
    const bgColumns = (y: number): number[] => {
      const cols: number[] = []
      for (let x = 0; x < 20; x++) {
        if (hasBg(x, y)) cols.push(x)
      }
      return cols
    }

    const wideCols = bgColumns(2)
    expect(wideCols.length).toBeGreaterThan(10)

    // Shrink the overlay: cells it no longer covers must lose the old
    // background, not show stale blocks from prevScreen.
    setStateSync(() => setLabel('1 new'))
    await settle()
    const narrowCols = bgColumns(2)
    expect(narrowCols.length).toBeLessThan(wideCols.length)
    // The narrower pill is centered, so its cell range is a subset of the
    // old range.
    for (const x of narrowCols) expect(wideCols).toContain(x)
  } finally {
    app.unmount()
  }
})

test('wide CJK cells under a repainting overlay are not corrupted', async () => {
  let setLabel: (s: string) => void = () => {}
  const bg = 'rgb(200,200,200)'
  function App() {
    const [label, set] = React.useState('Jump to bottom')
    setLabel = set
    return (
      <AlternateScreen>
        <Box width={21} height={2} flexDirection="column">
          <Box flexGrow={1} flexDirection="column">
            <Text>一二三四五六七八九十</Text>
          </Box>
          <Box position="absolute" bottom={0} alignSelf="center">
            <Box>
              <Text backgroundColor={bg}> {label} </Text>
            </Box>
          </Box>
        </Box>
      </AlternateScreen>
    )
  }
  const stdout = Object.assign(
    new Writable({
      write(_chunk, _encoding, done) {
        done()
      },
    }),
    { columns: 21, rows: 2, isTTY: true },
  ) as unknown as NodeJS.WriteStream
  const app = renderSync(<App />, {
    stdout,
    patchConsole: false,
    exitOnCtrlC: false,
  })
  try {
    await settle()
    const ink = instances.get(stdout) as unknown as {
      frontFrame: { screen: Parameters<typeof cellAt>[0] }
    }
    setStateSync(() => setLabel('1 new'))
    await settle()
    // Every SpacerTail in the bottom row must belong to a Wide head cell —
    // no orphaned spacers left over the CJK line.
    const screen = ink.frontFrame.screen
    for (let x = 0; x < 21; x++) {
      const cell = cellAt(screen, x, 1)
      if (cell?.width !== CellWidth.SpacerTail) continue
      const head = cellAt(screen, x - 1, 1)
      expect(head?.width).toBe(CellWidth.Wide)
    }
  } finally {
    app.unmount()
  }
})
