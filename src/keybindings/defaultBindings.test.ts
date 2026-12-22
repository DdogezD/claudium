import { expect, test } from 'bun:test'
import { DEFAULT_BINDINGS } from './defaultBindings.js'
import { parseBindings } from './parser.js'
import { resolveKey } from './resolver.js'

test('ctrl+_ is no longer bound to chat:undo', () => {
  const bindings = parseBindings(DEFAULT_BINDINGS)
  const ctrlUnderscore = bindings.find(
    b =>
      b.context === 'Chat' &&
      b.chord.length === 1 &&
      b.chord[0]!.key === '_' &&
      b.chord[0]!.ctrl &&
      !b.chord[0]!.shift,
  )
  expect(ctrlUnderscore).toBeUndefined()
})

test('ctrl+shift+- and ctrl+shift+_ both trigger chat:undo', () => {
  const bindings = parseBindings(DEFAULT_BINDINGS)
  const shiftDash = bindings.find(
    b =>
      b.context === 'Chat' &&
      b.chord.length === 1 &&
      b.chord[0]!.key === '-' &&
      b.chord[0]!.ctrl &&
      b.chord[0]!.shift,
  )
  const shiftUnderscore = bindings.find(
    b =>
      b.context === 'Chat' &&
      b.chord.length === 1 &&
      b.chord[0]!.key === '_' &&
      b.chord[0]!.ctrl &&
      b.chord[0]!.shift,
  )
  expect(shiftDash?.action).toBe('chat:undo')
  expect(shiftUnderscore?.action).toBe('chat:undo')
})

test('resolveKey maps the physical undo encoding to chat:undo', () => {
  const bindings = parseBindings(DEFAULT_BINDINGS)
  const key = {
    ctrl: true,
    shift: true,
    meta: false,
    super: false,
  }
  expect(resolveKey('-', key as never, ['Chat', 'Global'], bindings)).toEqual({
    type: 'match',
    action: 'chat:undo',
  })
  expect(resolveKey('_', key as never, ['Chat', 'Global'], bindings)).toEqual({
    type: 'match',
    action: 'chat:undo',
  })
})
