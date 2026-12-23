import { describe, expect, test } from 'bun:test'
import { syncItemKeys } from './VirtualMessageList.js'

type Item = { uuid: string }
const itemKey = (msg: Item) => msg.uuid

describe('syncItemKeys', () => {
  test('appends keys incrementally when only new items are added', () => {
    const first: Item[] = [{ uuid: 'a' }, { uuid: 'b' }]
    const initial = syncItemKeys([], [], true, first, itemKey)
    const next = syncItemKeys(initial.keys, initial.uuids, true, [
      ...first,
      { uuid: 'c' },
    ], itemKey)
    expect(next.keys).toEqual(['a', 'b', 'c'])
    expect(next.uuids).toEqual(['a', 'b', 'c'])
  })

  test('rebuilds keys when middleware reorders or replaces the middle', () => {
    const initial = syncItemKeys(
      [],
      [],
      true,
      [{ uuid: 'a' }, { uuid: 'b' }, { uuid: 'c' }],
      itemKey,
    )
    // reorderMessagesInUI pulls a tail tool_result next to its tool_use:
    // first uuid and length are unchanged, but the middle was reordered.
    const reordered = syncItemKeys(
      initial.keys,
      initial.uuids,
      true,
      [{ uuid: 'a' }, { uuid: 'c' }, { uuid: 'b' }],
      itemKey,
    )
    expect(reordered.keys).toEqual(['a', 'c', 'b'])
    expect(reordered.uuids).toEqual(['a', 'c', 'b'])
  })

  test('replaces the cache rather than mutating caller arrays on rebuild', () => {
    const keys = ['a', 'b']
    const uuids = ['a', 'b']
    const next = syncItemKeys(
      keys,
      uuids,
      true,
      [{ uuid: 'x' }, { uuid: 'y' }],
      itemKey,
    )
    expect(next.keys).toEqual(['x', 'y'])
    expect(keys).toEqual(['a', 'b'])
    expect(next.keys).not.toBe(keys)
  })
})
