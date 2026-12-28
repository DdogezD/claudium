import { describe, expect, test } from 'bun:test'
import { FpsTracker } from './fpsTracker.js'

describe('FpsTracker', () => {
  test('returns undefined before any complete interval', () => {
    const tracker = new FpsTracker()
    expect(tracker.getMetrics()).toBeUndefined()
    tracker.record(1)
    expect(tracker.getMetrics()).toBeUndefined()
  })

  test('uses frame intervals, not render durations, for FPS', () => {
    const tracker = new FpsTracker()
    // Two frames 50ms apart with tiny render durations → 20fps.
    for (let i = 0; i < 4; i++) {
      tracker.record(0.1)
      const until = performance.now() + 50
      while (performance.now() < until) {
        // busy wait so the interval is stable
      }
    }
    const metrics = tracker.getMetrics()!
    expect(metrics.averageFps).toBeGreaterThan(10)
    expect(metrics.averageFps).toBeLessThan(25)
    expect(metrics.low1PctFps).toBeGreaterThan(0)
  })

  test('excludes idle gaps from FPS math', () => {
    const tracker = new FpsTracker()
    for (let i = 0; i < 10; i++) tracker.record(1)
    const fast = tracker.getMetrics()!
    expect(fast.averageFps).toBeGreaterThan(50)

    // A long idle gap should not dilute active FPS.
    const until = performance.now() + 400
    while (performance.now() < until) {
      // busy wait > IDLE_GAP_MS
    }
    for (let i = 0; i < 10; i++) tracker.record(1)
    const after = tracker.getMetrics()!
    expect(after.averageFps).toBeGreaterThan(20)
  })

  test('ring buffer bounds memory across long sessions', () => {
    const tracker = new FpsTracker()
    for (let i = 0; i < 100_000; i++) tracker.record(1)
    const metrics = tracker.getMetrics()
    expect(metrics).toBeDefined()
    expect(Number.isFinite(metrics!.averageFps)).toBe(true)
    expect(metrics!.averageFps).toBeGreaterThan(0)
  })
})
