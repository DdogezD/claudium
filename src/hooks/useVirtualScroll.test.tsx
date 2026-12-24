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
    setClampBounds: noop,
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
