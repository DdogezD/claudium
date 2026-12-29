import { expect, test } from 'bun:test'
import Output from './output.js'
import {
  blitRegion,
  CharPool,
  clearRegion,
  createScreen,
  HyperlinkPool,
  StylePool,
} from './screen.js'
import { createSelectionState, getSelectedText } from './selection.js'

const stylePool = new StylePool()

function makeScreen(width = 20, height = 4) {
  return createScreen(width, height, stylePool, new CharPool(), new HyperlinkPool())
}

test('non-softWrap overlay clears stale softWrap flags so modal lines copy un-truncated with newlines', () => {
  const screen = makeScreen(20, 4)
  const out = new Output({ width: 20, height: 4, stylePool, screen })

  // Simulate underlying transcript: a soft-wrapped logical line spanning rows 0 and 1,
  // wrapping at column 5. If softWrap[1] leaks, 'Context' gets truncated to 'Conte'
  // and row 1 gets concatenated onto it.
  out.write(0, 0, 'abcde\nfghijklm', [false, true])
  out.get()
  expect(screen.softWrap[1]).toBe(5)

  // Re-render into a fresh buffer (like Ink does) with an overlay on rows 0-1
  // written WITHOUT softWrap flags, over the wrapped transcript base.
  const out2 = new Output({ width: 20, height: 4, stylePool, screen })
  out2.write(0, 0, 'abcde\nfghijklm', [false, true])
  out2.write(0, 0, 'Context\n  80%     ')
  out2.get()

  expect(screen.softWrap[1]).toBe(0)
  expect(screen.softWrap[2]).toBe(0)

  const sel = createSelectionState()
  sel.anchor = { col: 0, row: 0 }
  sel.focus = { col: 19, row: 1 }
  expect(getSelectedText(sel, screen)).toBe('Context\n  80%')
})

test('softWrap write preserves wrap joins and content-end columns', () => {
  const screen = makeScreen(10, 3)
  const out = new Output({ width: 10, height: 3, stylePool, screen })
  out.write(0, 0, 'hello worl\nd', [false, true])
  out.get()
  expect(screen.softWrap[1]).toBe(10)

  const sel = createSelectionState()
  sel.anchor = { col: 0, row: 0 }
  sel.focus = { col: 9, row: 1 }
  expect(getSelectedText(sel, screen)).toBe('hello world')
})

test('partial-width blitRegion clears softWrap instead of carrying wrap flags over surrounding columns', () => {
  const src = makeScreen(20, 2)
  const dst = makeScreen(20, 2)
  const srcOut = new Output({ width: 20, height: 2, stylePool, screen: src })
  srcOut.write(0, 0, 'abcdefghij\nk', [false, true])
  srcOut.get()
  expect(src.softWrap[1]).toBeGreaterThan(0)

  const dstOut = new Output({ width: 20, height: 2, stylePool, screen: dst })
  dstOut.write(0, 0, '0123456789ABCDEFGHIJ\n0123456789ABCDEFGHIJ')
  dstOut.get()
  expect(dst.softWrap[1]).toBe(0)

  // Narrow modal blitted over columns 5..15 must not join rows 0 and 1
  // or make row 0 truncate at column 10 (src.softWrap[1]).
  blitRegion(dst, src, 5, 0, 15, 2)
  expect(dst.softWrap[0]).toBe(0)
  expect(dst.softWrap[1]).toBe(0)

  // Full-width blit still copies softWrap flags intact.
  blitRegion(dst, src, 0, 0, 20, 2)
  expect(dst.softWrap[1]).toBe(src.softWrap[1])
})

test('clearRegion on full-width rows clears softWrap flags including the following row content-end', () => {
  const screen = makeScreen(20, 3)
  const out = new Output({ width: 20, height: 3, stylePool, screen })
  out.write(0, 0, 'abcdefghij\nklmno', [false, true])
  out.get()
  expect(screen.softWrap[1]).toBeGreaterThan(0)

  clearRegion(screen, 0, 0, 20, 2)
  expect(screen.softWrap[0]).toBe(0)
  expect(screen.softWrap[1]).toBe(0)
  expect(screen.softWrap[2]).toBe(0)
})
