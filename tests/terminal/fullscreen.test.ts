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
// A long CJK line exercises wide-character painting under the absolutely
// positioned Jump-to-bottom pill: the pill must paint over whole cells and
// never split a wide glyph, and clicking it must land back on the tail.
const cjkPrompt = "测试中文宽字符跳转底部提示条背景覆盖验证一二三四五六七八九十"

test(
  "Jump to bottom over a CJK wide line keeps wide glyphs intact and click returns to the tail",
  async () => {
    const s = await bootFullscreen()
    for (let i = 1; i <= 12; i++) await sendTurn(s, `${cjkPrompt}${i}`)
    await s.expectText("? for shortcuts", 10000)

    await s.write(keys.pageUp, 150)
    const scrolled = await s.expectText("Jump to bottom", 8000)
    expect(scrolled).not.toContain(`Reply: ${cjkPrompt}12`)

    // Locate the pill row and verify its styled background span over the
    // underlying conversation row with CJK glyphs still present around it.
    const pillRow = s.findRow("Jump to bottom")
    expect(pillRow).toBeGreaterThanOrEqual(0)
    const rowLine = s.lineText(pillRow)
    expect(rowLine).toContain("Jump to bottom")
    expect(rowLine).toMatch(/[一二三四五六七八九十]/)

    // Pill cells are contiguous and use userMessageBackground.
    let firstBg = -1
    let lastBg = -1
    let sawPillText = ""
    for (let col = 0; col < s.cols; col++) {
      const cell = s.cellAttrs(pillRow, col)
      expect(cell).not.toBeNull()
      if (cell!.bg === 3618615) {
        if (firstBg === -1) firstBg = col
        lastBg = col
        sawPillText += cell!.char
      }
    }
    expect(firstBg).toBeGreaterThanOrEqual(0)
    expect(lastBg).toBeGreaterThanOrEqual(firstBg)
    expect(sawPillText).toContain("Jump to bottom")
    // The pill background is a single contiguous run.
    for (let col = firstBg; col <= lastBg; col++) {
      expect(s.cellAttrs(pillRow, col)!.bg).toBe(3618615)
    }

    // Wide-character integrity across the whole visible screen: every width-2
    // cell is followed by its zero-width spacer, and no orphan spacer exists.
    for (let row = 0; row < s.rows; row++) {
      for (let col = 0; col < s.cols; col++) {
        const cell = s.cellAttrs(row, col)!
        if (cell.width === 2) {
          expect(col + 1).toBeLessThan(s.cols)
          expect(s.cellAttrs(row, col + 1)!.width).toBe(0)
        }
        if (cell.width === 0) {
          expect(col).toBeGreaterThan(0)
          expect(s.cellAttrs(row, col - 1)!.width).toBe(2)
        }
      }
    }

    // Clicking the pill returns to the bottom and removes it.
    await s.clickOnText("Jump to bottom")
    await s.expectText(`Reply: ${cjkPrompt}12`, 8000)
    const tail = await s.snap()
    expect(tail).not.toContain("Jump to bottom")

    // Scrolling up again and pressing Down also returns to the tail.
    await s.write(keys.pageUp, 150)
    await s.expectText("Jump to bottom", 8000)
    await s.write(keys.down, 150)
    const afterDown = await s.expectText(`Reply: ${cjkPrompt}12`, 8000)
    expect(afterDown).not.toContain("Jump to bottom")
  },
  60000,
)

test(
  "fullscreen /model validation row sits between blank rows and above the bottom",
  async () => {
    const s = await bootFullscreen()
    await s.write("/model slow-model", 120)
    await sleep(220)
    await s.write(keys.escape, 80)
    await s.write(keys.enter, 100)
    await s.expectText("Validating slow-model", 10000)
    await s.waitForRequest(
      request => !request.body?.stream && request.body?.model === "slow-model",
      5000,
    )

    const row = s.findRow("Validating slow-model")
    expect(row).toBeGreaterThan(0)
    expect(row).toBeLessThan(s.rows - 1)
    // Blank padded rows immediately above and below, not flush to the bottom.
    expect(s.lineText(row - 1).trim()).toBe("")
    expect(s.lineText(row + 1).trim()).toBe("")
    // The fullscreen divider sits above the validation block.
    const divider = s.findRow(/^▔+$/)
    expect(divider).toBeGreaterThanOrEqual(0)
    expect(divider).toBeLessThan(row)

    await s.write(keys.escape, 120)
    await s.expectText("Model switch cancelled.", 8000)
    const deadline = Date.now() + 5000
    while (s.abortCounts.value === 0 && Date.now() < deadline) await sleep(50)
    expect(s.abortCounts.value).toBeGreaterThan(0)
    expect(s.proc.exitCode).toBeNull()
  },
  35000,
)
