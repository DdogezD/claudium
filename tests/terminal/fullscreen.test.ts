// Fullscreen mode (CLAUDE_CODE_NO_FLICKER=1) scenarios in a real PTY.
import { afterEach, expect, test } from "bun:test"
import { sleep } from "./fakeApi"
import { keys, setupTerminal, type TerminalSession } from "./harness"

let active: TerminalSession | null = null

afterEach(async () => {
  if (active) {
    await active.shutdown()
    active = null
  }
})

const fullscreenEnv = { CLAUDE_CODE_NO_FLICKER: "1" }

async function bootFullscreen(options: Parameters<typeof setupTerminal>[0] = {}) {
  const session = await setupTerminal({
    cols: 100,
    rows: 30,
    ...options,
    extraEnv: { ...fullscreenEnv, ...(options.extraEnv ?? {}) },
  })
  active = session
  await session.expectText("? for shortcuts", 25000)
  await session.expectText("❯", 10000)
  return session
}

async function sendTurn(s: TerminalSession, text: string) {
  await s.expectText("❯", 5000)
  await s.write(text)
  await s.expectText(text, 5000)
  await s.write(keys.enter)
  await s.expectText(`Reply: ${text}`, 20000)
  await s.expectText("? for shortcuts", 10000)
}

test(
  "enters the alternate screen and renders turns there",
  async () => {
    const s = await bootFullscreen()
    expect(s.raw).toContain("\x1b[?1049h")
    expect(s.term.buffer.active.type).toBe("alternate")
    await sendTurn(s, "turn 1")
    expect(s.term.buffer.active.type).toBe("alternate")
    expect(s.proc.exitCode).toBeNull()
  },
  35000,
)

test(
  "scrolled-up view shows Jump to bottom, click and Down return to the tail",
  async () => {
    const s = await bootFullscreen()
    for (let i = 1; i <= 6; i++) await sendTurn(s, `turn ${i}`)
    await s.expectText("? for shortcuts", 10000)

    await s.write(keys.pageUp, 150)
    const pill = await s.expectText("Jump to bottom", 8000)
    expect(pill).not.toContain("Reply: turn 6")

    await s.clickOnText("Jump to bottom")
    await s.expectText("Reply: turn 6", 8000)
    const tail = await s.snap()
    expect(tail).not.toContain("Jump to bottom")

    await s.write(keys.pageUp, 150)
    await s.expectText("Jump to bottom", 8000)
    await s.write(keys.down, 150)
    const afterDown = await s.expectText("Reply: turn 6", 8000)
    expect(afterDown).not.toContain("Jump to bottom")
  },
  45000,
)

test(
  "Ctrl+C cancels a slow stream in fullscreen and accepts a follow-up",
  async () => {
    const s = await bootFullscreen()
    await s.write("SLOW_STREAM fullscreen")
    await s.expectText("SLOW_STREAM fullscreen", 5000)
    await s.write(keys.enter)
    await s.waitForRequest(
      request => request.body?.stream === true && JSON.stringify(request.body).includes("SLOW_STREAM"),
      15000,
    )
    await s.expectText("esc to interrupt", 10000)
    await s.write(keys.ctrlC, 150)
    await s.expectText("Interrupted", 10000)
    await s.expectText("? for shortcuts", 10000)
    expect(s.proc.exitCode).toBeNull()
    expect(s.term.buffer.active.type).toBe("alternate")

    await sendTurn(s, "after cancel")
    expect(s.term.buffer.active.type).toBe("alternate")
  },
  40000,
)

test(
  "resize keeps the alternate screen active and the process alive",
  async () => {
    const s = await bootFullscreen()
    await sendTurn(s, "before resize")
    await s.resize(80, 20, 250)
    expect(s.cols).toBe(80)
    expect(s.rows).toBe(20)
    // The CLI must stay in the alternate screen after the terminal is resized.
    await sleep(300)
    expect(s.term.buffer.active.type).toBe("alternate")
    expect(s.proc.exitCode).toBeNull()
    // The last alt-screen enter must not be followed by an alt-screen leave.
    const enter = s.raw.lastIndexOf("\x1b[?1049h")
    const leave = s.raw.lastIndexOf("\x1b[?1049l")
    expect(enter).toBeGreaterThan(leave)
  },
  35000,
)
