import { expect, test } from 'bun:test'
import { resolveWorktreeBaseRef } from './worktree.js'

test('resolveWorktreeBaseRef defaults to fresh and honours head', () => {
  expect(resolveWorktreeBaseRef(undefined)).toBe('fresh')
  expect(resolveWorktreeBaseRef(null)).toBe('fresh')
  expect(resolveWorktreeBaseRef({})).toBe('fresh')
  expect(resolveWorktreeBaseRef({ worktree: {} })).toBe('fresh')
  expect(resolveWorktreeBaseRef({ worktree: { baseRef: 'fresh' } })).toBe(
    'fresh',
  )
  expect(resolveWorktreeBaseRef({ worktree: { baseRef: 'head' } })).toBe('head')
})
