import { expect, test } from 'bun:test'
import type { ScrollBoxHandle } from '../ink/components/ScrollBox.js'
import { scrollCapabilitiesCode } from './useScrollCapabilities.js'

function fakeHandle(opts: {
  viewport: number
  height: number
  top?: number
  pending?: number
}): ScrollBoxHandle {
  return {
    getViewportHeight: () => opts.viewport,
    getFreshScrollHeight: () => opts.height,
    getScrollHeight: () => opts.height,
    getScrollTop: () => opts.top ?? 0,
    getPendingDelta: () => opts.pending ?? 0,
  } as unknown as ScrollBoxHandle
}

test('reports not scrollable for missing or unmeasured viewport', () => {
  expect(scrollCapabilitiesCode(null)).toBe(0)
  // A freshly mounted ScrollBox has no measured viewport (0) until the first
  // paint. Content height alone must not be reported as scrollable.
  expect(
    scrollCapabilitiesCode(fakeHandle({ viewport: 0, height: 20 })),
  ).toBe(0)
})

test('reports direction bits only when content overflows the viewport', () => {
  expect(scrollCapabilitiesCode(fakeHandle({ viewport: 10, height: 10 }))).toBe(
    0,
  )
  expect(scrollCapabilitiesCode(fakeHandle({ viewport: 10, height: 20 }))).toBe(
    2,
  )
  expect(
    scrollCapabilitiesCode(fakeHandle({ viewport: 10, height: 20, top: 5 })),
  ).toBe(3)
  expect(
    scrollCapabilitiesCode(fakeHandle({ viewport: 10, height: 20, top: 10 })),
  ).toBe(1)
  // Pending wheel delta counts toward the effective scroll position.
  expect(
    scrollCapabilitiesCode(
      fakeHandle({ viewport: 10, height: 20, top: 8, pending: 4 }),
    ),
  ).toBe(1)
})
