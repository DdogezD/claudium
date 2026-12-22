import { useCallback, useRef, useState } from 'react'
import type { PastedContent } from '../utils/config.js'

export type BufferEntry = {
  text: string
  cursorOffset: number
  pastedContents: Record<number, PastedContent>
  timestamp: number
}

export type UseInputBufferProps = {
  maxBufferSize: number
  debounceMs: number
}

export type UseInputBufferResult = {
  pushToBuffer: (
    text: string,
    cursorOffset: number,
    pastedContents?: Record<number, PastedContent>,
  ) => void
  undo: () => BufferEntry | undefined
  canUndo: boolean
  clearBuffer: () => void
}

type BufferState = {
  entries: BufferEntry[]
  index: number
}

export function useInputBuffer({
  maxBufferSize,
  debounceMs,
}: UseInputBufferProps): UseInputBufferResult {
  const [, forceRender] = useState(0)
  const stateRef = useRef<BufferState>({ entries: [], index: -1 })
  const lastPushTime = useRef<number>(0)
  const pendingPush = useRef<ReturnType<typeof setTimeout> | null>(null)

  const pushToBuffer = useCallback(
    (
      text: string,
      cursorOffset: number,
      pastedContents: Record<number, PastedContent> = {},
    ) => {
      const now = Date.now()

      // Clear any pending push
      if (pendingPush.current) {
        clearTimeout(pendingPush.current)
        pendingPush.current = null
      }

      // Debounce rapid changes
      if (now - lastPushTime.current < debounceMs) {
        pendingPush.current = setTimeout(
          pushToBuffer,
          debounceMs,
          text,
          cursorOffset,
          pastedContents,
        )
        return
      }

      lastPushTime.current = now

      const state = stateRef.current
      // Don't add if it's the same as the current entry
      if (state.entries[state.index]?.text === text) {
        return
      }

      // Truncate entries after the current position, then append
      const entries = [
        ...state.entries.slice(0, state.index + 1),
        { text, cursorOffset, pastedContents, timestamp: now },
      ]
      const trimmed =
        entries.length > maxBufferSize
          ? entries.slice(-maxBufferSize)
          : entries
      stateRef.current = { entries: trimmed, index: trimmed.length - 1 }
      forceRender(n => n + 1)
    },
    [debounceMs, maxBufferSize],
  )

  const undo = useCallback((): BufferEntry | undefined => {
    if (pendingPush.current) {
      clearTimeout(pendingPush.current)
      pendingPush.current = null
    }

    const state = stateRef.current
    const entry = state.entries[state.index]
    if (!entry) {
      return undefined
    }

    stateRef.current = { entries: state.entries, index: state.index - 1 }
    forceRender(n => n + 1)
    return entry
  }, [])

  const clearBuffer = useCallback(() => {
    stateRef.current = { entries: [], index: -1 }
    lastPushTime.current = 0
    if (pendingPush.current) {
      clearTimeout(pendingPush.current)
      pendingPush.current = null
    }
    forceRender(n => n + 1)
  }, [])

  const state = stateRef.current
  const canUndo = state.entries[state.index] !== undefined

  return {
    pushToBuffer,
    undo,
    canUndo,
    clearBuffer,
  }
}
