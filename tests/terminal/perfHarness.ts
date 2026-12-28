// Perf measurement helpers for the terminal E2E suite.
//
// Wraps setupTerminal() with:
//  - CLAUDE_CODE_FRAME_TIMING_LOG wired to a per-session frames.jsonl
//  - summarization of frame phase timings + frame intervals + memory
//
// A perf test runs a real fullscreen session, then calls summarize() to get a
// flat metrics object for assertions/reporting.

import { existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs"
import { join } from "node:path"
import { sanitizePath } from "../../src/utils/sessionStoragePortable"
import { sleep } from "./fakeApi"
import { keys, packageVersion, setupTerminal, type TerminalOptions, type TerminalSession } from "./harness"

export type FrameRecord = {
  t: number
  total: number
  renderer: number
  diff: number
  optimize: number
  write: number
  patches: number
  yoga: number
  commit: number
  yogaVisited: number
  yogaMeasured: number
  yogaCacheHits: number
  yogaLive: number
  rss: number
  heapUsed: number
  heapTotal?: number
  cpu: { user: number; system: number }
}

export type PerfSummary = {
  frames: number
  durationMs: number
  activeFps: number
  fpsP50: number
  fpsP95: number
  fpsP99: number
  frameMsP50: number
  frameMsP95: number
  frameMsP99: number
  maxFrameMs: number
  phases: Record<
    "renderer" | "diff" | "optimize" | "write" | "yoga" | "commit",
    { p50: number; p95: number; p99: number; max: number }
  >
  maxPatches: number
  totalPatches: number
  rssStart: number
  rssEnd: number
  rssPeak: number
  rssGrowth: number
  heapStart: number
  heapEnd: number
  heapPeak: number
}

export type PerfSession = {
  session: TerminalSession
  framesPath: string
  frames: () => FrameRecord[]
  summarize: (window?: { sinceMs?: number; untilMs?: number }) => PerfSummary
  reset(): void
  shutdown: () => Promise<void>
}

export const PERF_FULLSCREEN_ENV = { CLAUDE_CODE_NO_FLICKER: "1" } as const

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0
  const index = (p / 100) * (sorted.length - 1)
  const lower = Math.floor(index)
  const upper = Math.ceil(index)
  if (lower === upper) return sorted[lower]!
  return sorted[lower]! + (sorted[upper]! - sorted[lower]!) * (index - lower)
}

function round(v: number): number {
  return Math.round(v * 100) / 100
}

export async function startPerfSession(
  options: TerminalOptions = {},
): Promise<PerfSession> {
  let framesPath = ""
  // setupTerminal calls seed() before building the child env, so mutating this
  // object from the seed hook wires the log path discovered from ctx.root.
  const extraEnv: Record<string, string> = {
    ...PERF_FULLSCREEN_ENV,
    ...(options.extraEnv ?? {}),
  }
  const session = await setupTerminal({
    cols: 110,
    rows: 32,
    ...options,
    extraEnv,
    seed: ctx => {
      framesPath = join(ctx.root, "frames.jsonl")
      writeFileSync(framesPath, "")
      extraEnv.CLAUDE_CODE_FRAME_TIMING_LOG = framesPath
      options.seed?.(ctx)
    },
  })
  if (!framesPath) {
    // seed was always called above; this guards against future changes
    throw new Error("perf session frames log not initialized")
  }

  const frames = (): FrameRecord[] => {
    if (!existsSync(framesPath)) return []
    return readFileSync(framesPath, "utf8")
      .split("\n")
      .filter(line => line.trim().length > 0)
      .map(line => {
        try {
          return JSON.parse(line) as FrameRecord
        } catch {
          return null
        }
      })
      .filter((f): f is FrameRecord => f !== null)
  }

  const summarize = (
    window: { sinceMs?: number; untilMs?: number } = {},
  ): PerfSummary => {
    const all = frames().filter(
      f =>
        (window.sinceMs === undefined || f.t >= window.sinceMs) &&
        (window.untilMs === undefined || f.t <= window.untilMs),
    )
    const durations = all.map(f => f.total)
    const intervals: number[] = []
    for (let i = 1; i < all.length; i++) {
      intervals.push(all[i]!.t - all[i - 1]!.t)
    }
    const sortedDurations = [...durations].sort((a, b) => a - b)
    const sortedIntervals = [...intervals].sort((a, b) => a - b)
    const fpsOf = (intervalMs: number) => (intervalMs > 0 ? 1000 / intervalMs : 0)
    const spanSeconds = all.length > 1 ? (all.at(-1)!.t - all[0]!.t) / 1000 : 0
    const activeFps =
      spanSeconds > 0 ? intervals.length / spanSeconds : 0
    const phaseKeys = [
      "renderer",
      "diff",
      "optimize",
      "write",
      "yoga",
      "commit",
    ] as const
    const phases = Object.fromEntries(
      phaseKeys.map(key => {
        const values = all.map(f => f[key] ?? 0).sort((a, b) => a - b)
        return [
          key,
          {
            p50: round(percentile(values, 50)),
            p95: round(percentile(values, 95)),
            p99: round(percentile(values, 99)),
            max: round(values.at(-1) ?? 0),
          },
        ]
      }),
    ) as PerfSummary["phases"]
    const rssValues = all.map(f => f.rss)
    const heapValues = all.map(f => f.heapUsed)
    const rssStart = rssValues[0] ?? 0
    const rssEnd = rssValues.at(-1) ?? 0
    const rssPeak = rssValues.length > 0 ? Math.max(...rssValues) : 0
    const heapStart = heapValues[0] ?? 0
    const heapEnd = heapValues.at(-1) ?? 0
    const heapPeak = heapValues.length > 0 ? Math.max(...heapValues) : 0
    return {
      frames: all.length,
      durationMs: round((all.at(-1)?.t ?? 0) - (all[0]?.t ?? 0)),
      activeFps: round(activeFps),
      fpsP50: round(fpsOf(percentile(sortedIntervals, 50))),
      fpsP95: round(fpsOf(percentile(sortedIntervals, 95))),
      fpsP99: round(fpsOf(percentile(sortedIntervals, 99))),
      frameMsP50: round(percentile(sortedDurations, 50)),
      frameMsP95: round(percentile(sortedDurations, 95)),
      frameMsP99: round(percentile(sortedDurations, 99)),
      maxFrameMs: round(sortedDurations.at(-1) ?? 0),
      phases,
      maxPatches: all.reduce((m, f) => Math.max(m, f.patches), 0),
      totalPatches: all.reduce((m, f) => m + f.patches, 0),
      rssStart,
      rssEnd,
      rssPeak,
      rssGrowth: rssEnd - rssStart,
      heapStart,
      heapEnd,
      heapPeak,
    }
  }

  const reset = () => {
    writeFileSync(framesPath, "")
  }

  const shutdown = async () => {
    await session.shutdown()
  }

  return {
    session,
    framesPath,
    frames,
    summarize,
    reset,
    shutdown,
  }
}

export const MB = 1024 * 1024

export function formatSummary(summary: PerfSummary): Record<string, unknown> {
  return {
    frames: summary.frames,
    durationMs: summary.durationMs,
    activeFps: summary.activeFps,
    fpsP50: summary.fpsP50,
    fpsP95: summary.fpsP95,
    fpsP99: summary.fpsP99,
    frameMs: {
      p50: summary.frameMsP50,
      p95: summary.frameMsP95,
      p99: summary.frameMsP99,
      max: summary.maxFrameMs,
    },
    phases: summary.phases,
    patches: { max: summary.maxPatches, total: summary.totalPatches },
    rss: {
      startMb: round(summary.rssStart / MB),
      endMb: round(summary.rssEnd / MB),
      peakMb: round(summary.rssPeak / MB),
      growthMb: round(summary.rssGrowth / MB),
    },
    heap: {
      startMb: round(summary.heapStart / MB),
      endMb: round(summary.heapEnd / MB),
      peakMb: round(summary.heapPeak / MB),
    },
  }
}

// Seed a large, resumable transcript into the isolated config's projects dir.
// Returns the session id so the test can pass ["-r", sessionId] to the CLI.
export function seedLargeTranscript(
  ctx: { cfg: string; proj: string },
  options: { sessionId: string; pairs?: number; textChars?: number },
): string {
  const { sessionId } = options
  const pairs = options.pairs ?? 100
  const textChars = options.textChars ?? 300
  const dir = join(ctx.cfg, "projects", sanitizePath(ctx.proj))
  mkdirSync(dir, { recursive: true })
  const lines: string[] = []
  const now = Date.now() - pairs * 200
  let parent: string | null = null
  for (let i = 0; i < pairs; i++) {
    const userId = `aaaaaaaa-0000-4000-8000-${String(i).padStart(12, "0")}`
    const assistantId = `bbbbbbbb-0000-4000-8000-${String(i).padStart(12, "0")}`
    const prompt = `Seeded prompt ${i} ${"p".repeat(Math.max(0, textChars - 20))}`
    const reply = `Seeded reply ${i} ${"r".repeat(Math.max(0, textChars - 20))}`
    lines.push(
      JSON.stringify({
        parentUuid: parent,
        isSidechain: false,
        type: "user",
        message: { role: "user", content: prompt },
        uuid: userId,
        timestamp: new Date(now + i * 200).toISOString(),
        userType: "external",
        cwd: ctx.proj,
        sessionId,
        version: packageVersion,
      }),
    )
    lines.push(
      JSON.stringify({
        parentUuid: userId,
        isSidechain: false,
        type: "assistant",
        message: {
          id: `msg_seed_${i}`,
          type: "message",
          role: "assistant",
          model: "fixture-model",
          content: [{ type: "text", text: reply }],
          stop_reason: "end_turn",
          stop_sequence: null,
          usage: { input_tokens: 10, output_tokens: 5 },
        },
        uuid: assistantId,
        timestamp: new Date(now + i * 200 + 50).toISOString(),
        userType: "external",
        cwd: ctx.proj,
        sessionId,
        version: packageVersion,
      }),
    )
    parent = assistantId
  }
  writeFileSync(join(dir, `${sessionId}.jsonl`), lines.join("\n") + "\n")
  return sessionId
}

// Boot wait helper: fullscreen boot shows "? for shortcuts" once ready (unless
// restored state replaces the hint row).
export async function waitForFullscreenReady(session: TerminalSession): Promise<void> {
  await session.expectText("Claudium v", 25000)
  await session.expectText("❯", 10000)
}

export async function sendPrompt(
  session: TerminalSession,
  text: string,
  settleMs = 120,
): Promise<void> {
  await session.expectText("❯", 10000)
  await session.write(text, settleMs)
  await session.expectText(text, 5000)
  await session.write(keys.enter, 100)
}

export { keys, sleep }
