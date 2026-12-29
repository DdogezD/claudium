import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import App, { handleMouseEvent, processKeysInBatch } from './components/App.js'
import { appendChildNode, createNode, type DOMElement } from './dom.js'
import { EventEmitter } from './events/emitter.js'
import { clearHover, dispatchHover } from './hit-test.js'
import { nodeCache } from './node-cache.js'
import { createSelectionState } from './selection.js'
import type { ParsedInput, ParsedKey, ParsedMouse } from './parse-keypress.js'
import { FOCUS_IN, FOCUS_OUT } from './termio/csi.js'
import {
  getTerminalFocusState,
  resetTerminalFocusState,
  setTerminalFocused,
} from './terminal-focus-state.js'

// Mode-1003 motion streams a drag event for every cell the pointer crosses.
// The right button held down carries button code 0x22 (0x20 motion + 2 right),
// which must not be mistaken for a fresh right-click: that re-fired the paste
// handler dozens of times per gesture, queueing clipboard reads until the
// worker hit its timeout and fell back to the slow PowerShell reader.

beforeEach(() => {
  resetTerminalFocusState()
})

afterEach(() => {
  resetTerminalFocusState()
})

function makeApp() {
  const counts = {
    rightClicks: 0,
    dragMoves: 0,
    hovers: 0,
    clears: 0,
    inputs: 0,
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
      onClearHover: () => {
        counts.clears++
      },
      onMultiClick: () => {},
      dispatchKeyboardEvent: () => {},
    },
    internal_eventEmitter: new EventEmitter(),
    handleTerminalFocus: (focused: boolean) => {
      setTerminalFocused(focused)
    },
    handleInput: () => {
      counts.inputs++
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

function key(sequence: string, name = ''): ParsedKey {
  return {
    kind: 'key',
    name,
    fn: false,
    ctrl: false,
    meta: false,
    shift: false,
    option: false,
    super: false,
    sequence,
    raw: sequence,
    isPasted: false,
  }
}

function process(app: App, items: ParsedInput[]): void {
  processKeysInBatch(app, items, undefined, undefined)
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

  test('no-button motion is ignored while the terminal is blurred', () => {
    const { app, counts } = makeApp()
    setTerminalFocused(false)
    handleMouseEvent(app, mouse(0x23, 'press', 5, 10))
    expect(counts.hovers).toBe(0)
  })

  test('clicks are ignored while the terminal is blurred', () => {
    const { app, counts } = makeApp()
    setTerminalFocused(false)
    handleMouseEvent(app, mouse(2, 'press', 5, 10))
    expect(counts.rightClicks).toBe(0)
  })

  test('unknown focus state keeps handling motion (terminals without 1004)', () => {
    const { app, counts } = makeApp()
    expect(getTerminalFocusState()).toBe('unknown')
    handleMouseEvent(app, mouse(0x23, 'press', 5, 10))
    expect(counts.hovers).toBe(1)
  })
})

describe('terminal focus events', () => {
  test('FOCUS_OUT clears hover and resets hover dedupe', () => {
    const { app, counts } = makeApp()
    handleMouseEvent(app, mouse(0x23, 'press', 5, 10))
    expect(counts.hovers).toBe(1)

    process(app, [key(FOCUS_OUT)])
    expect(getTerminalFocusState()).toBe('blurred')
    expect(counts.clears).toBe(1)
    expect(app.lastHoverCol).toBe(-1)
    expect(app.lastHoverRow).toBe(-1)

    // Motion while blurred does not hover; after FOCUS_IN the same cell
    // (previously deduped) dispatches again.
    handleMouseEvent(app, mouse(0x23, 'press', 5, 10))
    expect(counts.hovers).toBe(1)
    process(app, [key(FOCUS_IN)])
    expect(getTerminalFocusState()).toBe('focused')
    handleMouseEvent(app, mouse(0x23, 'press', 5, 10))
    expect(counts.hovers).toBe(2)
  })

  test('ordinary input does not override a blurred focus state', () => {
    const { app, counts } = makeApp()
    process(app, [key(FOCUS_OUT)])
    expect(getTerminalFocusState()).toBe('blurred')
    process(app, [key('a', 'a')])
    expect(counts.inputs).toBe(1)
    expect(getTerminalFocusState()).toBe('blurred')
  })
})

describe('hover clearing in the DOM', () => {
  function box(rect: {
    x: number
    y: number
    width: number
    height: number
  }): DOMElement {
    const node = createNode('ink-box')
    nodeCache.set(node, rect)
    return node
  }

  test('clearHover fires onMouseLeave and empties the hovered set', () => {
    const root = box({ x: 0, y: 0, width: 20, height: 10 })
    const child = box({ x: 2, y: 3, width: 8, height: 2 })
    appendChildNode(root, child)
    let enters = 0
    let leaves = 0
    child._eventHandlers = {
      onMouseEnter: () => {
        enters++
      },
      onMouseLeave: () => {
        leaves++
      },
    }
    const hovered = new Set<DOMElement>()
    dispatchHover(root, 5, 4, hovered)
    expect(enters).toBe(1)

    clearHover(hovered)
    expect(leaves).toBe(1)
    expect(hovered.size).toBe(0)
  })

  test('out-of-bounds hover clears instead of sticking to the last node', () => {
    const root = box({ x: 0, y: 0, width: 20, height: 10 })
    const child = box({ x: 2, y: 3, width: 8, height: 2 })
    appendChildNode(root, child)
    let leaves = 0
    child._eventHandlers = {
      onMouseEnter: () => {},
      onMouseLeave: () => {
        leaves++
      },
    }
    const hovered = new Set<DOMElement>()
    dispatchHover(root, 5, 4, hovered)
    expect(hovered.size).toBe(1)

    dispatchHover(root, 50, 50, hovered)
    expect(leaves).toBe(1)
    expect(hovered.size).toBe(0)
  })

  test('clearHover skips detached nodes', () => {
    const node = box({ x: 0, y: 0, width: 5, height: 1 })
    let leaves = 0
    node._eventHandlers = {
      onMouseLeave: () => {
        leaves++
      },
    }
    const hovered = new Set<DOMElement>([node])
    clearHover(hovered)
    expect(leaves).toBe(0)
    expect(hovered.size).toBe(0)
  })
})
