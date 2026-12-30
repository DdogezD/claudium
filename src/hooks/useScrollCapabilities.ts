import {
  type RefObject,
  useCallback,
  useLayoutEffect,
  useReducer,
  useSyncExternalStore,
} from 'react'
import type { ScrollBoxHandle } from '../ink/components/ScrollBox.js'

const SCROLL_UP = 1
const SCROLL_DOWN = 2

/**
 * Quantized scroll capabilities for the given scroll handle: bit 0 = can
 * scroll up, bit 1 = can scroll down. Quantizing to a number keeps
 * useSyncExternalStore stable (primitive snapshot) and only re-renders when
 * the capability bits actually flip, never per scroll frame.
 */
export function scrollCapabilitiesCode(
  handle: ScrollBoxHandle | null | undefined,
): number {
  if (!handle) return 0
  const viewport = handle.getViewportHeight()
  // viewport is 0 until the first paint measures the ScrollBox. Reporting
  // "scrollable" against an unmeasured viewport made freshly mounted short
  // dialogs flash a scroll hint.
  if (viewport <= 0) return 0
  const height = handle.getFreshScrollHeight
    ? handle.getFreshScrollHeight()
    : handle.getScrollHeight()
  if (height <= viewport) return 0
  const top = handle.getScrollTop() + handle.getPendingDelta()
  let code = 0
  if (top > 0) code |= SCROLL_UP
  if (top + viewport < height) code |= SCROLL_DOWN
  return code
}

export type ScrollCapabilities = {
  canScrollUp: boolean
  canScrollDown: boolean
  scrollable: boolean
}

export function decodeScrollCapabilities(code: number): ScrollCapabilities {
  return {
    canScrollUp: (code & SCROLL_UP) !== 0,
    canScrollDown: (code & SCROLL_DOWN) !== 0,
    scrollable: code !== 0,
  }
}

/**
 * Subscribes to a ScrollBoxHandle and returns whether its content currently
 * overflows the viewport (and in which directions). Safe with an undefined
 * ref or handle: reports not scrollable.
 *
 * ScrollBox's handle.subscribe only fires on imperative scroll methods, not
 * on content-height growth. So we also re-check after each React commit and
 * re-render only when the quantized code actually changes.
 */
export function useScrollCapabilities(
  scrollRef?: RefObject<ScrollBoxHandle | null> | null,
): ScrollCapabilities {
  // Depend on scrollRef.current (not just the ref object): on the first commit
  // modal/scroll refs are still null during render, and attaching them later
  // must re-subscribe to the real handle — otherwise useSyncExternalStore stays
  // attached to nothing forever and scroll hints never appear.
  const handle = scrollRef?.current ?? null
  const subscribe = useCallback(
    (listener: () => void) => {
      if (!handle) return () => {}
      const unsubScroll = handle.subscribe(listener)
      const unsubGeometry = handle.subscribeGeometry(listener)
      return () => {
        unsubScroll()
        unsubGeometry()
      }
    },
    [handle],
  )
  const code = useSyncExternalStore(subscribe, () =>
    scrollCapabilitiesCode(scrollRef?.current),
  )

  const [, forceUpdate] = useReducer((n: number) => n + 1, 0)
  useLayoutEffect(() => {
    const current = scrollRef?.current ?? null
    if (current !== handle || scrollCapabilitiesCode(current) !== code) {
      forceUpdate()
    }
  })

  return decodeScrollCapabilities(code)
}
