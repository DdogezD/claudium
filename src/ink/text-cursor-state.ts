import { useSyncExternalStore } from 'react'

/**
 * Tracks focused text inputs that show an editable cursor. While a text input
 * is active, keys like ← move the caret and must not be treated as
 * navigation/back by surrounding dialogs or footers.
 */
const activeNodes = new Set<object>()
const listeners = new Set<() => void>()

function notify(): void {
  for (const listener of listeners) listener()
}

export function setTextCursorActive(node: object, active: boolean): void {
  const had = activeNodes.has(node)
  if (active === had) return
  if (active) activeNodes.add(node)
  else activeNodes.delete(node)
  notify()
}

export function hasActiveTextCursor(): boolean {
  return activeNodes.size > 0
}

export function subscribeTextCursor(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** Reactive boolean: true while a text input caret is active. */
export function useHasActiveTextCursor(): boolean {
  return useSyncExternalStore(subscribeTextCursor, hasActiveTextCursor)
}
