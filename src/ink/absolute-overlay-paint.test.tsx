import { afterEach, beforeEach, expect, test } from 'bun:test'
import chalk from 'chalk'
import React from 'react'
import { Writable } from 'node:stream'
import Box from './components/Box.js'
import Text from './components/Text.js'
import { AlternateScreen } from './components/AlternateScreen.js'
import ScrollBox, { type ScrollBoxHandle } from './components/ScrollBox.js'
import { createNode, markDirty, setStyle } from './dom.js'
import type { DOMElement } from './dom.js'
import instances from './instances.js'
import { nodeCache } from './node-cache.js'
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

test('pill over half-covered CJK cells keeps its background and repairs uncovered halves', async () => {
  const width = 24
  const pillBg = 'rgb(200,200,200)'
  const lineBg = 'rgb(100,100,100)'
  const cjk = [...'一二三四五六七八九十甲乙']
  let setLabel: (s: string) => void = () => {}
  let overlayRef: DOMElement | null = null
  function App() {
    const [label, setLabelState] = React.useState('Jump to bottom')
    setLabel = setLabelState
    return (
      <AlternateScreen>
        <Box width={width} height={2} flexDirection="column">
          <Box flexGrow={1} flexDirection="column" justifyContent="flex-end">
            <Box backgroundColor={lineBg}>
              <Text>一二三四五六七八九十甲乙</Text>
            </Box>
          </Box>
          <Box
            position="absolute"
            bottom={0}
            alignSelf="center"
            ref={r => {
              overlayRef = r
            }}
          >
            <Box>
              <Text backgroundColor={pillBg} dim>
                {' '}
                {label} ↓{' '}
              </Text>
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
    { columns: width, rows: 2, isTTY: true },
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

    const expectFrame = (): void => {
      const screen = ink.frontFrame.screen
      expect(overlayRef).not.toBeNull()
      const rect = nodeCache.get(overlayRef!)
      expect(rect).toBeDefined()
      const start = Math.floor(rect!.x)
      const end = start + Math.floor(rect!.width)
      const hasBg = (styleId: number, color: string): boolean =>
        ink.stylePool
          .get(styleId)
          .some(style => style.code.includes(color))

      const problems: string[] = []
      let fullyOutside = 0
      let split = 0
      for (let x = 0; x < width; x++) {
        const cell = cellAt(screen, x, 1)!
        const inPill = x >= start && x < end
        if (cell.width === CellWidth.SpacerTail) {
          const head = cellAt(screen, x - 1, 1)
          if (head?.width !== CellWidth.Wide) {
            problems.push(`x=${x} orphan SpacerTail`)
          }
        }
        if (cell.width === CellWidth.Wide) {
          const tail = cellAt(screen, x + 1, 1)
          if (tail?.width !== CellWidth.SpacerTail) {
            problems.push(`x=${x} orphan Wide head`)
          }
        }
        // A SpacerTail is never drawn; its Wide head carries the visible bg.
        const bgCell =
          cell.width === CellWidth.SpacerTail
            ? cellAt(screen, x - 1, 1)
            : cell
        const hasPillBg =
          bgCell !== undefined && hasBg(bgCell.styleId, '48;2;200;200;200')
        const hasLineBg =
          bgCell !== undefined && hasBg(bgCell.styleId, '48;2;100;100;100')
        if (inPill) {
          if (!hasPillBg) {
            problems.push(`x=${x} covered cell missing pill bg`)
          }
          if (cell.width !== CellWidth.Narrow) {
            problems.push(`x=${x} covered cell width=${cell.width}`)
          }
        } else {
          if (hasPillBg) {
            problems.push(`x=${x} uncovered cell kept pill bg`)
          }
          if (x < cjk.length * 2 && !hasLineBg) {
            problems.push(`x=${x} uncovered cell lost line bg`)
          }
        }
      }

      for (let i = 0; i < cjk.length; i++) {
        const x = i * 2
        const headOut = x < start || x >= end
        const tailOut = x + 1 < start || x + 1 >= end
        if (headOut && tailOut) {
          fullyOutside++
          const head = cellAt(screen, x, 1)!
          const tail = cellAt(screen, x + 1, 1)!
          if (head.width !== CellWidth.Wide || head.char !== cjk[i]) {
            problems.push(`x=${x} intact wide char ${cjk[i]} was corrupted`)
          }
          if (tail.width !== CellWidth.SpacerTail) {
            problems.push(`x=${x + 1} intact wide char tail was corrupted`)
          }
        } else if (headOut || tailOut) {
          split++
        }
      }
      // Fixture must cover both an untouched wide char (e.g. 一 at left) and
      // wide chars split by a pill edge.
      expect(fullyOutside).toBeGreaterThan(0)
      expect(split).toBeGreaterThan(0)
      expect(problems).toEqual([])
    }

    expectFrame()
    setStateSync(() => setLabel('1 new'))
    await settle()
    expectFrame()
  } finally {
    app.unmount()
  }
})

test('pill blitted over scrolled background rows keeps the line bg on uncovered wide halves', async () => {
  const width = 24
  const height = 6
  const pillBg = 'rgb(200,200,200)'
  const lineBg = 'rgb(70,70,70)'
  const rowText = '一二三四五六七八九十甲乙'
  const scrollRef = React.createRef<ScrollBoxHandle>()
  function App() {
    const rows = Array.from({ length: 20 }, () => rowText)
    return (
      <AlternateScreen>
        <Box
          width={width}
          height={height}
          flexDirection="column"
          overflow="hidden"
        >
          <ScrollBox ref={scrollRef} flexGrow={1} flexDirection="column">
            <Box
              flexDirection="column"
              backgroundColor={lineBg}
              paddingBottom={1}
            >
              {rows.map((text, i) => (
                <Text key={i}>{text}</Text>
              ))}
            </Box>
          </ScrollBox>
          <Box position="absolute" bottom={0} alignSelf="center">
            <Box>
              <Text backgroundColor={pillBg} dim>
                {' '}
                Jump to bottom ↓{' '}
              </Text>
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
    { columns: width, rows: height, isTTY: true },
  ) as unknown as NodeJS.WriteStream
  const app = renderSync(<App />, {
    stdout,
    patchConsole: false,
    exitOnCtrlC: false,
  })
  try {
    await settle()
    const ink = instances.get(stdout) as unknown as {
      setAltScreenActive(active: boolean, mouseTracking?: boolean): void
      frontFrame: { screen: Parameters<typeof cellAt>[0] }
      stylePool: { get(id: number): Array<{ code: string }> }
    }
    ink.setAltScreenActive(true, true)
    app.rerender(<App />)
    await settle()
    scrollRef.current!.scrollTo(14)
    await settle()

    const screen = ink.frontFrame.screen
    const hasBg = (styleId: number, code: string): boolean =>
      ink.stylePool.get(styleId).some(style => style.code.includes(code))
    const y = height - 1
    // The pill is 18 cells wide, centered at x=3..20. The line row is 12 wide
    // chars (x=0..23) with heads at even columns.
    // Left edge covers the SpacerTail at x=3: the uncovered head at x=2 turns
    // into a narrow blank that keeps the line background.
    const leftHalf = cellAt(screen, 2, y)!
    expect(leftHalf.width).toBe(CellWidth.Narrow)
    expect(leftHalf.char).toBe(' ')
    expect(hasBg(leftHalf.styleId, '48;2;70;70;70')).toBe(true)
    // Right edge covers the Wide head at x=20: the uncovered tail at x=21
    // keeps the line background.
    const rightHalf = cellAt(screen, 21, y)!
    expect(rightHalf.width).toBe(CellWidth.Narrow)
    expect(rightHalf.char).toBe(' ')
    expect(hasBg(rightHalf.styleId, '48;2;70;70;70')).toBe(true)
    // Every cell in the row keeps either the pill or the line background and
    // no SpacerTail is orphaned from its Wide head.
    for (let x = 0; x < width; x++) {
      const cell = cellAt(screen, x, y)!
      if (cell.width === CellWidth.SpacerTail) {
        expect(cellAt(screen, x - 1, y)!.width).toBe(CellWidth.Wide)
        continue
      }
      expect(
        hasBg(cell.styleId, '48;2;200;200;200') ||
          hasBg(cell.styleId, '48;2;70;70;70'),
      ).toBe(true)
    }
  } finally {
    app.unmount()
  }
})
