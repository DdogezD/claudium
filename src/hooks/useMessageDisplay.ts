import { randomUUID } from 'crypto'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useAppStateMaybeOutsideOfProvider } from '../state/AppState.js'
import type { AppState } from '../state/AppState.js'
import {
  executeMessageDisplayHooks,
  hasMessageDisplayHook,
  type MessageDisplayResult,
} from '../utils/hooks.js'

export type MessageDisplayState = {
  /** True while hidden hooks are still running and the text must not render yet. */
  pending: boolean
  /** True when a hook asked to hide the message text. */
  hidden: boolean
  /** Text to render; the original text unless a hook replaced it. */
  displayText: string
}

/**
 * Applies MessageDisplay hooks to a single assistant text block.
 *
 * Performance: when no MessageDisplay hook is configured, or when verbose is
 * enabled (verbose always shows the original text), this hook does no async
 * work and returns the original text immediately.
 */
export function useMessageDisplay({
  text,
  verbose,
}: {
  text: string
  verbose: boolean
}): MessageDisplayState {
  // Only the session-hook slice is needed; the partial AppState satisfies the
  // hook executor's session-hook lookup without subscribing to the whole store.
  const sessionHooks = useAppStateMaybeOutsideOfProvider(s => s.sessionHooks)
  const appState = useMemo(
    () => (sessionHooks !== undefined ? ({ sessionHooks } as AppState) : undefined),
    [sessionHooks],
  )

  const hasHooks = !verbose && hasMessageDisplayHook(appState)
  const turnIdRef = useRef<string | null>(null)
  const messageIdRef = useRef<string | null>(null)
  if (turnIdRef.current === null) {
    turnIdRef.current = randomUUID()
  }
  if (messageIdRef.current === null) {
    messageIdRef.current = randomUUID()
  }

  const triggerKey = hasHooks ? text : null
  const [resolved, setResolved] = useState<{
    key: string
    result: MessageDisplayResult
  } | null>(null)

  useEffect(() => {
    if (triggerKey === null) {
      return
    }
    let cancelled = false
    const controller = new AbortController()
    executeMessageDisplayHooks({
      delta: text,
      turnId: turnIdRef.current!,
      messageId: messageIdRef.current!,
      index: 0,
      final: true,
      signal: controller.signal,
      appState,
    })
      .then(result => {
        if (!cancelled) {
          setResolved({ key: triggerKey, result })
        }
      })
      .catch(() => {
        if (!cancelled) {
          setResolved({ key: triggerKey, result: { hidden: false } })
        }
      })
    return () => {
      cancelled = true
      controller.abort()
    }
  }, [triggerKey, text, appState])

  if (triggerKey === null) {
    return { pending: false, hidden: false, displayText: text }
  }
  if (resolved?.key !== triggerKey) {
    return { pending: true, hidden: false, displayText: text }
  }
  if (resolved.result.hidden) {
    return { pending: false, hidden: true, displayText: text }
  }
  return {
    pending: false,
    hidden: false,
    displayText: resolved.result.text ?? text,
  }
}
