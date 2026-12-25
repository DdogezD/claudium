import { describe, expect, test } from 'bun:test'
import App, { handleMouseEvent } from './components/App.js'
import { createSelectionState } from './selection.js'
import type { ParsedMouse } from './parse-keypress.js'

// Mode-1003 motion streams a drag event for every cell the pointer crosses.
// The right button held down carries button code 0x22 (0x20 motion + 2 right),
// which must not be mistaken for a fresh right-click: that re-fired the paste
// handler dozens of times per gesture, queueing clipboard reads until the
// worker hit its timeout and fell back to the slow PowerShell reader.

function makeApp() {
  const counts = {
    rightClicks: 0,
    dragMoves: 0,
    hovers: 0,
  }
  const selection = createSelectionState()
  const app = {
    props: {
      selection,
      onClickAt: () => false,
      onRightClickAt: () => {
        counts.rightClicks++
        return true
      },
      onRightClickCopy: () => {},
      onSelectionChange: () => {},
      onSelectionDrag: () => {
        counts.dragMoves++
      },
      onHoverAt: () => {
        counts.hovers++
      },
      onMultiClick: () => {},
    },
    lastHoverCol: -1,
    lastHoverRow: -1,
    clickCount: 0,
    lastClickTime: 0,
    lastClickCol: -1,
    lastClickRow: -1,
    pendingHyperlinkTimer: null,
  } as unknown as App
  return { app, selection, counts }
}

function mouse(
  button: number,
  action: 'press' | 'release',
  col = 5,
  row = 10,
): ParsedMouse {
  return { kind: 'mouse', button, action, col, row, sequence: '' }
}

describe('handleMouseEvent motion handling', () => {
  test('a right-button drag motion does not fire a right-click', () => {
    const { app, counts } = makeApp()
    handleMouseEvent(app, mouse(0x22, 'press', 5, 10))
    handleMouseEvent(app, mouse(0x22, 'press', 6, 10))
    handleMouseEvent(app, mouse(0x22, 'press', 7, 11))
    expect(counts.rightClicks).toBe(0)
  })

  test('an actual right press still fires exactly one right-click', () => {
    const { app, counts } = makeApp()
    handleMouseEvent(app, mouse(2, 'press', 5, 10))
    expect(counts.rightClicks).toBe(1)
  })

  test('right drag motion does not start a text selection', () => {
    const { app, selection } = makeApp()
    handleMouseEvent(app, mouse(0x22, 'press', 5, 10))
    expect(selection.isDragging).toBe(false)
  })

  test('left drag motion still extends the selection', () => {
    const { app, counts, selection } = makeApp()
    handleMouseEvent(app, mouse(0, 'press', 5, 10))
    expect(selection.isDragging).toBe(true)
    handleMouseEvent(app, mouse(0x20, 'press', 6, 10))
    expect(counts.dragMoves).toBe(1)
  })

  test('no-button motion dispatches hover', () => {
    const { app, counts } = makeApp()
    handleMouseEvent(app, mouse(0x23, 'press', 5, 10))
    expect(counts.hovers).toBe(1)
  })
})
