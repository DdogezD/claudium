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
  return { src: make(), dst: make() }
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
