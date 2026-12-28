export type FpsMetrics = {
  averageFps: number
  low1PctFps: number
}

const MAX_SAMPLES = 2048
// Gaps longer than this mean the process was idle (waiting on the user, API,
// shrink/expand) rather than rendering — exclude them from FPS math.
const IDLE_GAP_MS = 250

/**
 * Tracks frame timing for session usage metrics.
 *
 * FPS is derived from wall-clock intervals between consecutive frames (not
 * render duration): a frame that takes 2ms but arrives 50ms after the previous
 * one is 20fps, not 500fps. `low1PctFps` is the 1st percentile of those
 * intervals. Samples live in a fixed-size ring so long sessions don't grow
 * memory without bound.
 */
export class FpsTracker {
  private intervals = new Float64Array(MAX_SAMPLES)
  private count = 0
  private nextIndex = 0
  private lastFrameTime: number | undefined

  record(durationMs: number): void {
    const now = performance.now()
    if (this.lastFrameTime !== undefined) {
      const interval = now - this.lastFrameTime
      if (interval > 0 && interval < IDLE_GAP_MS) {
        this.intervals[this.nextIndex] = interval
        this.nextIndex = (this.nextIndex + 1) % MAX_SAMPLES
        if (this.count < MAX_SAMPLES) this.count++
      }
    }
    this.lastFrameTime = now
    // durationMs is retained in the signature for callers / stats.observe;
    // FPS math uses real inter-frame gaps.
    void durationMs
  }

  getMetrics(): FpsMetrics | undefined {
    if (this.count === 0) return undefined

    const sorted = Array.from(this.intervals.subarray(0, this.count)).sort(
      (a, b) => b - a,
    )
    const totalIntervalMs = sorted.reduce((sum, ms) => sum + ms, 0)
    if (totalIntervalMs <= 0) return undefined

    const averageFps = (this.count / totalIntervalMs) * 1000
    // 1st percentile of frame-interval durations → "low 1% FPS".
    const p99Index = Math.max(0, Math.ceil(sorted.length * 0.01) - 1)
    const p99IntervalMs = sorted[p99Index]!
    const low1PctFps = p99IntervalMs > 0 ? 1000 / p99IntervalMs : 0

    return {
      averageFps: Math.round(averageFps * 100) / 100,
      low1PctFps: Math.round(low1PctFps * 100) / 100,
    }
  }
}
