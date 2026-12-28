// Fullscreen performance scenarios measured through the real-terminal E2E
// harness. Each scenario boots the CLI in fullscreen mode with frame timing
// logging, drives a workload, and prints a PERF_RESULT line (JSON) that can be
// compared across runs.
//
// Run: bun test tests/terminal/perf.test.ts
// Env:
//   PERF_WRITE_BASELINE=1  rewrite the generated section of docs/perf-baseline.md
//                          (full run only — skipped when PERF_SCENARIOS filters)
//   PERF_SCENARIOS=a,b      only run named scenarios (stream, spinner, history)
//   PERF_HISTORY_PAIRS=N    seeded user/assistant pairs for history (default 500)
//   PERF_HISTORY_CHARS=N    chars per seeded message (default 240)

import { afterAll, afterEach, expect, test } from "bun:test"
import { readFileSync, renameSync, writeFileSync } from "node:fs"
import { join, resolve } from "node:path"
import {
  formatSummary,
  keys,
  MB,
  seedLargeTranscript,
  sendPrompt,
  sleep,
  startPerfSession,
  waitForFullscreenReady,
  type PerfSession,
  type PerfSummary,
} from "./perfHarness"

const projectRoot = resolve(import.meta.dir, "../..")
const only = (process.env.PERF_SCENARIOS ?? "")
  .split(",")
  .map(s => s.trim())
  .filter(Boolean)
const writeBaseline = process.env.PERF_WRITE_BASELINE === "1"
const BASELINE_BEGIN = "<!-- PERF_BASELINE:BEGIN -->"
const BASELINE_END = "<!-- PERF_BASELINE:END -->"
const EXPECTED_ROWS = 5

let active: PerfSession | null = null
const results: Array<{ name: string; summary: PerfSummary }> = []

afterEach(async () => {
  if (active) {
    await active.shutdown()
    active = null
  }
})

afterAll(() => {
  if (!writeBaseline || only.length > 0) return
  if (results.length !== EXPECTED_ROWS) return
  writeBaselineDoc()
})

function shouldRun(name: string): boolean {
  return only.length === 0 || only.includes(name)
}

function report(name: string, summary: PerfSummary): void {
  results.push({ name, summary })
  process.stdout.write(
    `PERF_RESULT ${name} ${JSON.stringify(formatSummary(summary))}\n`,
  )
}

function writeBaselineDoc(): void {
  const generated: string[] = [
    BASELINE_BEGIN,
    "",
    "| scenario | frames | activeFps | fps p50/p95/p99 | frame ms p50/p95/p99/max | renderer p50 | diff p50 | yoga p50 | commit p50 | patches max | RSS start→end (peak) | heap start→end (peak) |",
    "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |",
  ]
  for (const { name, summary } of results) {
    generated.push(
      `| ${name} | ${summary.frames} | ${summary.activeFps} | ${summary.fpsP50}/${summary.fpsP95}/${summary.fpsP99} | ` +
        `${summary.frameMsP50}/${summary.frameMsP95}/${summary.frameMsP99}/${summary.maxFrameMs} | ` +
        `${summary.phases.renderer.p50} | ${summary.phases.diff.p50} | ${summary.phases.yoga.p50} | ${summary.phases.commit.p50} | ` +
        `${summary.maxPatches} | ${(summary.rssStart / MB).toFixed(1)}→${(summary.rssEnd / MB).toFixed(1)} (${(summary.rssPeak / MB).toFixed(1)}) MB | ` +
        `${(summary.heapStart / MB).toFixed(1)}→${(summary.heapEnd / MB).toFixed(1)} (${(summary.heapPeak / MB).toFixed(1)}) MB |`,
    )
  }
  generated.push("")
  generated.push("## Raw summaries")
  generated.push("")
  for (const { name, summary } of results) {
    generated.push("### " + name)
    generated.push("")
    generated.push("```json")
    generated.push(JSON.stringify(formatSummary(summary), null, 2))
    generated.push("```")
    generated.push("")
  }
  generated.push(BASELINE_END)

  const docPath = join(projectRoot, "docs/perf-baseline.md")
  const existing = readFileSync(docPath, "utf8")
  const start = existing.indexOf(BASELINE_BEGIN)
  const end = existing.indexOf(BASELINE_END)
  if (start === -1 || end === -1 || end < start) {
    throw new Error(
      "docs/perf-baseline.md is missing PERF_BASELINE markers; regenerate manually",
    )
  }
  const next =
    existing.slice(0, start) +
    generated.join("\n") +
    existing.slice(end + BASELINE_END.length)
  const tmpPath = `${docPath}.tmp`
  writeFileSync(tmpPath, next)
  renameSync(tmpPath, docPath)
}

// Wait for the stream to finish: the idle footer hint returns.
async function waitStreamDone(s: PerfSession): Promise<void> {
  await s.session.expectText("? for shortcuts", 30000)
}

test(
  "streaming text keeps frame rate and memory stable",
  async () => {
    if (!shouldRun("stream")) return
    // 80 deltas ~120 chars each at 25ms cadence (~2s of streaming).
    const perf = await startPerfSession({ cols: 110, rows: 32 })
    active = perf
    await waitForFullscreenReady(perf.session)
    perf.reset()
    const startWindow = Date.now()
    await sendPrompt(perf.session, "STREAM:80:25:120")
    await perf.session.expectText("line 0 ", 10000)
    await waitStreamDone(perf)
    await sleep(300)
    const endWindow = Date.now()
    const summary = perf.summarize({ sinceMs: startWindow, untilMs: endWindow })
    expect(summary.frames).toBeGreaterThan(10)
    report("stream", summary)
  },
  90000,
)

test(
  "idle spinner animation is cheap",
  async () => {
    if (!shouldRun("spinner")) return
    const perf = await startPerfSession({ cols: 110, rows: 32 })
    active = perf
    await waitForFullscreenReady(perf.session)
    // Slow request holds the spinner running for a few seconds.
    await perf.session.write("SLOW_STREAM spinner", 120)
    await perf.session.write(keys.enter, 100)
    await perf.session.waitForRequest(
      r => r.body?.stream === true && JSON.stringify(r.body).includes("SLOW_STREAM"),
      15000,
    )
    await perf.session.expectText("esc to interrupt", 10000)
    await sleep(500)
    perf.reset()
    const startWindow = Date.now()
    await sleep(2500)
    const endWindow = Date.now()
    await perf.session.write(keys.ctrlC, 150)
    await perf.session.expectText("Interrupted", 10000)
    const summary = perf.summarize({ sinceMs: startWindow, untilMs: endWindow })
    expect(summary.frames).toBeGreaterThan(5)
    report("spinner", summary)
  },
  90000,
)

test(
  "large history: resume, append, scroll",
  async () => {
    if (!shouldRun("history")) return
    const pairs = Number(process.env.PERF_HISTORY_PAIRS ?? 500)
    const sessionId = "12345678-1234-4123-8123-1234567890ab"
    const perf = await startPerfSession({
      cols: 110,
      rows: 32,
      args: ["-r", sessionId],
      seed: ctx => {
        seedLargeTranscript(ctx, {
          sessionId,
          pairs,
          textChars: Number(process.env.PERF_HISTORY_CHARS ?? 240),
        })
      },
    })
    active = perf
    await perf.session.expectText("Seeded reply " + (pairs - 1), 30000)
    await perf.session.expectText("❯", 10000)
    await sleep(500)
    const resumeSummary = perf.summarize()
    expect(resumeSummary.frames).toBeGreaterThan(0)
    report(`history-resume-${pairs}`, resumeSummary)

    // Append a turn to the large history: streaming + rendering pipeline over
    // the full message list.
    perf.reset()
    const startStream = Date.now()
    await sendPrompt(perf.session, "STREAM:60:25:120")
    await perf.session.expectText("line 0 ", 10000)
    await waitStreamDone(perf)
    await sleep(300)
    const streamSummary = perf.summarize({
      sinceMs: startStream,
      untilMs: Date.now(),
    })
    report(`history-stream-${pairs}`, streamSummary)

    // Scroll through the history.
    perf.reset()
    const startScroll = Date.now()
    for (let i = 0; i < 6; i++) {
      await perf.session.write(keys.pageUp, 120)
    }
    for (let i = 0; i < 6; i++) {
      await perf.session.write(keys.pageDown, 120)
    }
    await sleep(300)
    const scrollSummary = perf.summarize({
      sinceMs: startScroll,
      untilMs: Date.now(),
    })
    expect(scrollSummary.frames).toBeGreaterThan(0)
    report(`history-scroll-${pairs}`, scrollSummary)
  },
  150000,
)
