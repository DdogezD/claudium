import { expect, test } from 'bun:test'
import { orderHints, type HintKind } from './DialogHints.js'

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
