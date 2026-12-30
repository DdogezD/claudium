import { expect, test } from 'bun:test'
import React from 'react'
import { Writable } from 'node:stream'
import type { ScrollBoxHandle } from '../ink/components/ScrollBox.js'
import { renderSync } from '../ink/root.js'
import { useVirtualScroll } from './useVirtualScroll.js'

// Simulates the real failure: on the first render the ScrollBox hasn't been
// laid out yet (viewportHeight === 0), so the hook picks its cold-start tail
// slice. Once layout completes, getViewportHeight() reports a real height —
// but no scroll event fires, so without an explicit re-render the mounted
// range never grows to cover the viewport and the top of the screen stays as
// empty spacer ("大片空白" on long resumed sessions).
function makeFakeScrollHandle(realViewportHeight: number): ScrollBoxHandle {
  let reads = 0
  const noop = () => {}
  return {
    scrollTo: noop,
    scrollBy: noop,
    scrollToElement: noop,
    scrollToBottom: noop,
    getScrollTop: () => 0,
    getPendingDelta: () => 0,
    getScrollHeight: () => 1000,
    getFreshScrollHeight: () => 1000,
    getViewportHeight: () => (reads++ === 0 ? 0 : realViewportHeight),
    getViewportTop: () => 0,
    isSticky: () => true,
    subscribe: () => () => {},
    subscribeGeometry: () => () => {},
    setClampBounds: noop,
    setScrollPosition: noop,
  }
}

// Scroll state helper for the jump-to-bottom regression: reports a real
// viewport, lets the test move scrollTop and flip sticky between renders.
function makeMutableScrollHandle() {
  const noop = () => {}
  let sticky = true
  let scrollTop = 0
  let pending = 0
  const listeners = new Set<() => void>()
  const handle: ScrollBoxHandle = {
    scrollTo: noop,
    scrollBy: noop,
    scrollToElement: noop,
    scrollToBottom: noop,
    getScrollTop: () => scrollTop,
    getPendingDelta: () => pending,
    getScrollHeight: () => 12000,
    getFreshScrollHeight: () => 12000,
    getViewportHeight: () => 24,
    getViewportTop: () => 0,
    isSticky: () => sticky,
    subscribe: l => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    subscribeGeometry: () => () => {},
    setClampBounds: noop,
    setScrollPosition: noop,
  }
  return {
    handle,
    setSticky(next: boolean) {
      sticky = next
    },
    setScroll(next: number) {
      scrollTop = next
    },
    setPending(next: number) {
      pending = next
    },
    notify() {
      for (const l of listeners) l()
    },
  }
}

function Probe({
  scrollRef,
  onRange,
}: {
  scrollRef: React.RefObject<ScrollBoxHandle | null>
  onRange: (range: readonly [number, number]) => void
}) {
  const keys = React.useMemo(
    () => Array.from({ length: 200 }, (_, i) => `k${i}`),
    [],
  )
  const { range } = useVirtualScroll(scrollRef, keys, 80)
  onRange(range)
  return null
}

test('re-renders to expand a cold-start range once the viewport height is known', async () => {
  const handle = makeFakeScrollHandle(24)
  const scrollRef = { current: handle }
  let lastRange: readonly [number, number] = [0, 0]

  const stdout = Object.assign(
    new Writable({
      write(_chunk, _encoding, done) {
        done()
      },
    }),
    { columns: 80, rows: 24, isTTY: true },
  ) as unknown as NodeJS.WriteStream

  const app = renderSync(
    <Probe scrollRef={scrollRef} onRange={r => (lastRange = r)} />,
    { stdout, patchConsole: false, exitOnCtrlC: false },
  )
  try {
    // Cold-start range covers the tail COLD_START_COUNT=30 items.
    expect(lastRange[1]).toBe(200)
    expect(lastRange[0]).toBe(170)

    // Give the viewport-ready follow-up render a tick to run.
    await new Promise(resolve => setTimeout(resolve, 100))

    // With the viewport now reporting 24 rows, the range must expand beyond
    // the 30-item tail to cover the viewport + overscan.
    expect(lastRange[0]).toBeLessThan(170)
    expect(lastRange[1]).toBe(200)
  } finally {
    app.unmount()
  }
})

test('does not keep re-rendering once the viewport height is known', async () => {
  const handle = makeFakeScrollHandle(24)
  const scrollRef = { current: handle }
  let renders = 0

  function CountingProbe() {
    renders++
    const keys = React.useMemo(
      () => Array.from({ length: 200 }, (_, i) => `k${i}`),
      [],
    )
    useVirtualScroll(scrollRef, keys, 80)
    return null
  }

  const stdout = Object.assign(
    new Writable({
      write(_chunk, _encoding, done) {
        done()
      },
    }),
    { columns: 80, rows: 24, isTTY: true },
  ) as unknown as NodeJS.WriteStream

  const app = renderSync(<CountingProbe />, {
    stdout,
    patchConsole: false,
    exitOnCtrlC: false,
  })
  try {
    await new Promise(resolve => setTimeout(resolve, 100))
    const afterSettle = renders
    await new Promise(resolve => setTimeout(resolve, 150))
    expect(renders).toBe(afterSettle)
  } finally {
    app.unmount()
  }
})

test('jump-to-bottom mounts the tail even when scroll jumped far in one commit', async () => {
  // Regression: scrolled far up, user clicks Jump to bottom (sticky +
  // scrollToBottom). The committed scrollTop delta is huge, and the slide cap
  // used to truncate the mounted range to prevEnd + 25 — leaving the viewport
  // inside bottomSpacer (a full-black frame). Sticky snaps must mount the tail
  // immediately.
  const scroll = makeMutableScrollHandle()
  const scrollRef = { current: scroll.handle }
  let lastRange: readonly [number, number] = [0, 0]
  let renderedRanges: Array<readonly [number, number]> = []
  const keys = Array.from({ length: 1000 }, (_, i) => `k${i}`)

  function BigProbe() {
    const { range } = useVirtualScroll(scrollRef, keys, 80)
    lastRange = range
    renderedRanges.push(range)
    return null
  }

  const stdout = Object.assign(
    new Writable({
      write(_chunk, _encoding, done) {
        done()
      },
    }),
    { columns: 80, rows: 24, isTTY: true },
  ) as unknown as NodeJS.WriteStream

  const app = renderSync(<BigProbe />, {
    stdout,
    patchConsole: false,
    exitOnCtrlC: false,
  })
  try {
    await new Promise(resolve => setTimeout(resolve, 50))

    // Scroll up into the middle: sticky off, scrollTop far from the tail.
    // The mounted window is bounded (MAX_MOUNTED_ITEMS, actual coverage) so
    // its end sits well below the 1000-item tail.
    scroll.setSticky(false)
    scroll.setScroll(1500)
    scroll.notify()
    await new Promise(resolve => setTimeout(resolve, 50))
    expect(lastRange[1]).toBeLessThan(900)

    // Jump to bottom: sticky on, scrollTop jumps to the tail in one commit.
    // Every render after the jump must cover the tail — an intermediate render
    // truncated by the slide cap leaves the viewport inside bottomSpacer, which
    // is the full-black frame users saw after clicking Jump to bottom.
    renderedRanges = []
    scroll.setSticky(true)
    scroll.setScroll(11000)
    scroll.notify()
    await new Promise(resolve => setTimeout(resolve, 50))

    expect(renderedRanges.length).toBeGreaterThan(0)
    for (const r of renderedRanges) {
      expect(r[1]).toBe(1000)
    }
  } finally {
    app.unmount()
  }
})
