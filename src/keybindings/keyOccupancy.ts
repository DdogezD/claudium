import { useLayoutEffect, useSyncExternalStore } from 'react'

/**
 * Runtime registry for keys claimed by components outside the keybinding
 * config (e.g. ← cycling values in /config, collapsing TreeSelect nodes,
 * switching groups in DomainRulesDialog, editing options in
 * ElicitationDialog). Keybinding config alone can't see those handlers,
 * so components that consume ← declare occupancy here. Back navigation
 * ("←/Esc to go back") checks this alongside keybindings and text cursors
 * so both its hint and its handler stay accurate.
 */
const counts = new Map<string, number>()
const listeners = new Set<() => void>()

function bump(): void {
  for (const l of listeners) l()
}

export function claimKey(key: string): () => void {
  const next = (counts.get(key) ?? 0) + 1
  counts.set(key, next)
  bump()
  return () => {
    const cur = counts.get(key) ?? 0
    if (cur <= 1) counts.delete(key)
    else counts.set(key, cur - 1)
    bump()
  }
}

export function isKeyClaimed(key: string): boolean {
  return (counts.get(key) ?? 0) > 0
}

function subscribe(cb: () => void): () => void {
  listeners.add(cb)
  return () => {
    listeners.delete(cb)
  }
}

export function useKeyClaimed(key: string): boolean {
  return useSyncExternalStore(subscribe, () => isKeyClaimed(key))
}

/** Declare that this component consumes `key` while `active` is true. */
export function useClaimKey(key: string, active = true): void {
  useLayoutEffect(() => {
    if (!active) return
    return claimKey(key)
  }, [key, active])
}
