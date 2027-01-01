import { expect, test } from 'bun:test'
import {
  blitRegion,
  cellAt,
  CellWidth,
  CharPool,
  createScreen,
  HyperlinkPool,
  setCellAt,
  StylePool,
} from './screen.js'

function makeScreens() {
  // blitRegion copies packed char IDs directly between screens, so the
  // source and destination must share pools like the renderer's buffers do.
  const stylePool = new StylePool()
  const charPool = new CharPool()
  const hyperlinkPool = new HyperlinkPool()
  const make = () => {
    const screen = createScreen(20, 2, stylePool, charPool, hyperlinkPool)
    const put = (x: number, y: number, char: string, width = CellWidth.Narrow) =>
      setCellAt(screen, x, y, {
        char,
        styleId: stylePool.none,
        width,
        hyperlink: undefined,
      })
    return { screen, put }
  }
  return { src: make(), dst: make(), stylePool }
}

function bgStyle(stylePool: StylePool, sgr: string): number {
  return stylePool.intern([
    { type: 'ansi', code: `\x1b[${sgr}m`, endCode: '\x1b[49m' },
  ])
}

test('blitRegion clears an orphaned wide head at the left boundary', () => {
  const { src, dst } = makeScreens()
  // dst has a wide char at (5,0)-(6,0); the blit starts at x=6 and overwrites
  // the SpacerTail with source content.
  dst.put(5, 0, '中', CellWidth.Wide)
  src.put(6, 0, 'x')
  src.put(7, 0, 'y')

  blitRegion(dst.screen, src.screen, 6, 0, 10, 1)

  const head = cellAt(dst.screen, 5, 0)!
  const blitted = cellAt(dst.screen, 6, 0)!
  expect(head.width).not.toBe(CellWidth.Wide)
  expect(head.char).toBe(' ')
  expect(blitted.char).toBe('x')
  expect(blitted.width).toBe(CellWidth.Narrow)
})

test('blitRegion does not leave a SpacerTail at the left boundary', () => {
  const { src, dst } = makeScreens()
  // src has a wide char at (4,0)-(5,0); the blit starts at x=5 so only the
  // SpacerTail would be copied.
  src.put(4, 0, '文', CellWidth.Wide)
  src.put(6, 0, 'z')

  blitRegion(dst.screen, src.screen, 5, 0, 10, 1)

  const cell = cellAt(dst.screen, 5, 0)!
  expect(cell.width).toBe(CellWidth.Narrow)
  expect(cell.char).toBe(' ')
  expect(cellAt(dst.screen, 6, 0)!.char).toBe('z')
})

test('blitRegion completes a SpacerTail for a wide char at the right boundary', () => {
  const { src, dst } = makeScreens()
  // src has a wide char at (5,0)-(6,0); blit stops before the tail.
  src.put(5, 0, '字', CellWidth.Wide)
  src.put(7, 0, 'q')

  blitRegion(dst.screen, src.screen, 0, 0, 6, 1)

  expect(cellAt(dst.screen, 5, 0)!.width).toBe(CellWidth.Wide)
  expect(cellAt(dst.screen, 6, 0)!.width).toBe(CellWidth.SpacerTail)
  expect(cellAt(dst.screen, 7, 0)!.char).toBe(' ')
})

test('blitRegion clears an orphaned SpacerTail when overwriting a wide char with narrow content', () => {
  const { src, dst } = makeScreens()
  // dst has a wide char at (5,0)-(6,0); src overwrites x=5 with a narrow char
  // and the blit stops at x=6.
  dst.put(5, 0, '宽', CellWidth.Wide)
  src.put(5, 0, 'a')

  blitRegion(dst.screen, src.screen, 0, 0, 6, 1)

  expect(cellAt(dst.screen, 5, 0)!.char).toBe('a')
  expect(cellAt(dst.screen, 5, 0)!.width).toBe(CellWidth.Narrow)
  expect(cellAt(dst.screen, 6, 0)!.width).toBe(CellWidth.Narrow)
})

test('blitRegion keeps the wide-char pair valid when the right edge overlaps another wide char', () => {
  const { src, dst } = makeScreens()
  // dst has a wide char at (6,0)-(7,0). src blit puts a wide char at (5,0)
  // whose tail lands at x=6 (inside dst's wide char).
  dst.put(6, 0, '旧', CellWidth.Wide)
  src.put(5, 0, '新', CellWidth.Wide)

  blitRegion(dst.screen, src.screen, 0, 0, 6, 1)

  expect(cellAt(dst.screen, 5, 0)!.width).toBe(CellWidth.Wide)
  expect(cellAt(dst.screen, 6, 0)!.width).toBe(CellWidth.SpacerTail)
  expect(cellAt(dst.screen, 7, 0)!.width).toBe(CellWidth.Narrow)
})

test('blitRegion keeps the head background on an orphaned tail at the right boundary', () => {
  const { src, dst, stylePool } = makeScreens()
  const lineBg = bgStyle(stylePool, '48;2;70;70;70')
  // dst has a background-styled wide char at (5,0)-(6,0); the blit overwrites
  // x=5 with narrow content and stops at x=6.
  setCellAt(dst.screen, 5, 0, {
    char: '宽',
    styleId: lineBg,
    width: CellWidth.Wide,
    hyperlink: undefined,
  })
  src.put(5, 0, 'a')

  blitRegion(dst.screen, src.screen, 0, 0, 6, 1)

  expect(cellAt(dst.screen, 5, 0)!.char).toBe('a')
  const orphan = cellAt(dst.screen, 6, 0)!
  expect(orphan.width).toBe(CellWidth.Narrow)
  expect(orphan.char).toBe(' ')
  expect(orphan.styleId).toBe(lineBg)
})

test('blitRegion keeps the head background when clearing an orphaned head at the left boundary', () => {
  const { src, dst, stylePool } = makeScreens()
  const lineBg = bgStyle(stylePool, '48;2;70;70;70')
  // dst has a background-styled wide char at (5,0)-(6,0); the blit starts at
  // x=6 and replaces the SpacerTail.
  setCellAt(dst.screen, 5, 0, {
    char: '中',
    styleId: lineBg,
    width: CellWidth.Wide,
    hyperlink: undefined,
  })
  src.put(6, 0, 'x')

  blitRegion(dst.screen, src.screen, 6, 0, 10, 1)

  const head = cellAt(dst.screen, 5, 0)!
  expect(head.width).toBe(CellWidth.Narrow)
  expect(head.char).toBe(' ')
  expect(head.styleId).toBe(lineBg)
})

test('blitRegion keeps the old head background on the tail orphaned by a wide blit edge', () => {
  const { src, dst, stylePool } = makeScreens()
  const lineBg = bgStyle(stylePool, '48;2;70;70;70')
  // dst has a background-styled wide char at (6,0)-(7,0). The blit writes a
  // wide char at (5,0) whose SpacerTail lands on the old head at x=6.
  setCellAt(dst.screen, 6, 0, {
    char: '旧',
    styleId: lineBg,
    width: CellWidth.Wide,
    hyperlink: undefined,
  })
  src.put(5, 0, '新', CellWidth.Wide)

  blitRegion(dst.screen, src.screen, 0, 0, 6, 1)

  expect(cellAt(dst.screen, 5, 0)!.width).toBe(CellWidth.Wide)
  expect(cellAt(dst.screen, 6, 0)!.width).toBe(CellWidth.SpacerTail)
  const orphan = cellAt(dst.screen, 7, 0)!
  expect(orphan.width).toBe(CellWidth.Narrow)
  expect(orphan.char).toBe(' ')
  expect(orphan.styleId).toBe(lineBg)
})

test('blitRegion keeps the source head background when blanking a clipped tail at the left boundary', () => {
  const { src, dst, stylePool } = makeScreens()
  const srcBg = bgStyle(stylePool, '48;2;90;90;90')
  // src has a background-styled wide char at (4,0)-(5,0); the blit starts at
  // x=5 so only the SpacerTail would be copied.
  setCellAt(src.screen, 4, 0, {
    char: '文',
    styleId: srcBg,
    width: CellWidth.Wide,
    hyperlink: undefined,
  })
  src.put(6, 0, 'z')

  blitRegion(dst.screen, src.screen, 5, 0, 10, 1)

  const cell = cellAt(dst.screen, 5, 0)!
  expect(cell.width).toBe(CellWidth.Narrow)
  expect(cell.char).toBe(' ')
  expect(cell.styleId).toBe(srcBg)
  expect(cellAt(dst.screen, 6, 0)!.char).toBe('z')
})
