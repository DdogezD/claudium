import { expect, test } from 'bun:test'
import {
  backHint,
  cancelHint,
  closeHint,
  exitHint,
  isLeftArrowOccupied,
  orderHints,
  scrollHint,
  type HintKind,
} from './DialogHints.js'
import { claimKey } from '../../keybindings/keyOccupancy.js'
import { setTextCursorActive } from '../../ink/text-cursor-state.js'

type Item = { action: string; kind?: HintKind }

test('orders hints navigate → action → back → close → exit, keeping order within a kind', () => {
  const hints: Item[] = [
    { action: 'close', kind: 'close' },
    { action: 'stop', kind: 'action' },
    { action: 'first action', kind: 'action' },
    { action: 'back', kind: 'back' },
    { action: 'select', kind: 'navigate' },
    { action: 'exit', kind: 'exit' },
    { action: 'default-kind action' },
  ]

  expect(orderHints(hints).map(h => h.action)).toEqual([
    'select',
    'stop',
    'first action',
    'default-kind action',
    'back',
    'close',
    'exit',
  ])
})

test('orderHints leaves an already-ordered list unchanged', () => {
  const hints: Item[] = [
    { action: 'navigate', kind: 'navigate' },
    { action: 'action', kind: 'action' },
    { action: 'back', kind: 'back' },
    { action: 'close', kind: 'close' },
  ]
  expect(orderHints(hints).map(h => h.action)).toEqual(
    hints.map(h => h.action),
  )
})

test('dismiss hint factories produce the canonical Esc bindings and labels', () => {
  const onClick = () => {}
  expect(closeHint({ onClick })).toEqual({
    keybinding: {
      action: 'confirm:no',
      context: 'Confirmation',
      fallback: 'Esc',
    },
    action: 'close',
    kind: 'close',
    onClick,
  })
  expect(backHint({ onClick })).toEqual({
    keybinding: {
      action: 'confirm:no',
      context: 'Confirmation',
      fallback: 'Esc',
    },
    action: 'go back',
    kind: 'back',
    onClick,
  })
  expect(cancelHint({ onClick })).toEqual({
    keybinding: {
      action: 'confirm:no',
      context: 'Confirmation',
      fallback: 'Esc',
    },
    action: 'cancel',
    kind: 'close',
    onClick,
  })
  expect(exitHint({ onClick })).toEqual({
    keybinding: {
      action: 'confirm:no',
      context: 'Confirmation',
      fallback: 'Esc',
    },
    action: 'exit',
    kind: 'exit',
    onClick,
  })
  // Explicit context and literal shortcuts pass through.
  expect(closeHint({ context: 'Settings' })).toMatchObject({
    keybinding: { action: 'confirm:no', context: 'Settings', fallback: 'Esc' },
    action: 'close',
    kind: 'close',
  })
  expect(backHint({ shortcut: '←' })).toEqual({
    shortcut: '←',
    action: 'go back',
    kind: 'back',
    onClick: undefined,
  })
})

test('places scroll hints right after navigate hints and before actions', () => {
  const hints: Item[] = [
    { action: 'back', kind: 'back' },
    { action: 'close', kind: 'close' },
    { action: 'scroll', kind: 'scroll' },
    { action: 'select', kind: 'navigate' },
    { action: 'confirm', kind: 'action' },
  ]
  expect(orderHints(hints).map(h => h.action)).toEqual([
    'select',
    'scroll',
    'confirm',
    'back',
    'close',
  ])
})

test('scrollHint defaults to arrow keys with a scroll label', () => {
  expect(scrollHint()).toMatchObject({
    shortcut: '↑/↓',
    action: 'scroll',
    kind: 'scroll',
  })
})

test('isLeftArrowOccupied: an active text caret holds ←, an idle caret does not', () => {
  const owner = {}
  setTextCursorActive(owner, true)
  try {
    expect(isLeftArrowOccupied(null)).toBe(true)
    expect(isLeftArrowOccupied(null, [], { caretIsIdle: true })).toBe(false)
    // Runtime key claims still occupy ← even when the caret is idle.
    const release = claimKey('left')
    try {
      expect(isLeftArrowOccupied(null, [], { caretIsIdle: true })).toBe(true)
    } finally {
      release()
    }
  } finally {
    setTextCursorActive(owner, false)
  }
})
