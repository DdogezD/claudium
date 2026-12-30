// REPL scenarios driven through the real CLI in a PTY with a fake API.
import { afterEach, expect, test } from "bun:test"
import { keys, packageVersion, setupTerminal, withTerminal, type TerminalSession } from "./harness"

let active: TerminalSession | null = null

afterEach(async () => {
  if (active) {
    await active.shutdown()
    active = null
  }
})

async function boot(options: Parameters<typeof setupTerminal>[0] = {}) {
  const session = await setupTerminal(options)
  active = session
  await session.expectText("? for shortcuts", 25000)
  await session.expectText("❯", 10000)
  return session
}

test(
  "boots to the splash, model footer and prompt",
  async () => {
    const s = await boot()
    const screen = await s.snap()
    expect(screen).toContain(`Claudium v${packageVersion}`)
    expect(screen).toContain("fixture-model")
    expect(screen).toContain("API Usage Billing")
    expect(screen).toContain(s.proj)
    expect(screen).toContain("❯")
  },
  30000,
)

test(
  "submits a prompt and shows the assistant reply from the API",
  async () => {
    const s = await boot()
    await s.write("hello terminal")
    await s.expectText("hello terminal", 5000)
    await s.write(keys.enter)
    const screen = await s.expectText("Reply: hello terminal", 20000)
    expect(screen).toContain("hello terminal")

    const streamed = await s.waitForRequest(
      request => request.body?.stream === true && JSON.stringify(request.body).includes("hello terminal"),
      10000,
    )
    expect(streamed.path).toBe("/v1/messages")
    expect(streamed.headers.authorization).toBe("Bearer test-token")
    expect(streamed.body.model).toBe("fixture-model")
    await s.expectText("? for shortcuts", 10000)
  },
  30000,
)

test(
  "Ctrl+C interrupts a slow stream and the session accepts a follow-up",
  async () => {
    const s = await boot()
    await s.write("SLOW_STREAM please")
    await s.expectText("SLOW_STREAM please", 5000)
    await s.write(keys.enter)
    await s.waitForRequest(
      request => request.body?.stream === true && JSON.stringify(request.body).includes("SLOW_STREAM"),
      15000,
    )
    // Only interrupt once the CLI is actually streaming (footer says it can be interrupted).
    await s.expectText("esc to interrupt", 10000)
    await s.write(keys.ctrlC, 150)
    const interrupted = await s.expectText("Interrupted", 10000)
    expect(interrupted).toContain("What should Claudium do instead?")
    await s.expectText("? for shortcuts", 10000)

    await s.write("after cancel")
    await s.expectText("after cancel", 5000)
    await s.write(keys.enter)
    await s.expectText("Reply: after cancel", 15000)
    expect(s.proc.exitCode).toBeNull()
  },
  40000,
)

test(
  "Esc restores the original queued draft after sending it immediately",
  async () => {
    const s = await boot({ extraEnv: { ANTHROPIC_MODEL: "slow-model" } })
    const queued = "Explain the literal <task-notification> marker"
    await s.write("first running turn")
    await s.write(keys.enter)
    await s.waitForRequest(request =>
      request.body?.stream === true && JSON.stringify(request.body.messages).includes("first running turn"),
    )
    await s.write(queued)
    await s.write(keys.enter)
    await s.expectText(/Enter to send|enter to send/i, 5000)
    await s.write(keys.enter)
    await s.waitForRequest(request =>
      request.body?.stream === true && JSON.stringify(request.body.messages).includes(queued),
    )
    await s.expectText("esc to interrupt", 5000)
    await s.write(keys.escape, 150)
    const screen = await s.expectText(`❯\u00a0${queued}`, 5000)
    expect(screen.split("\n").findLast(line => line.startsWith("❯"))?.trimEnd()).toBe(`❯\u00a0${queued}`)
  },
  40000,
)

test(
  "Esc restores a prompt supplied as a CLI argument",
  async () => {
    const prompt = "initial CLI prompt"
    const s = await setupTerminal({ args: [prompt], extraEnv: { ANTHROPIC_MODEL: "slow-model" } })
    active = s
    await s.waitForRequest(request =>
      request.body?.stream === true && JSON.stringify(request.body.messages).includes(prompt),
    )
    await s.expectText("esc to interrupt", 5000)
    await s.write(keys.escape, 150)
    const screen = await s.expectText(`❯\u00a0${prompt}`, 5000)
    expect(screen.split("\n").findLast(line => line.startsWith("❯"))?.trimEnd()).toBe(`❯\u00a0${prompt}`)
  },
  30000,
)

test(
  "double Ctrl+C asks for confirmation and exits",
  async () => {
    const s = await boot()
    await s.write(keys.ctrlC, 80)
    await s.expectText(/Press Ctrl-C again to exit/i, 5000)
    await s.write(keys.ctrlC, 80)
    const code = await s.waitForExit(5000)
    expect(code).toBe(0)
  },
  30000,
)

test(
  "double Ctrl+D on an empty prompt asks for confirmation and exits",
  async () => {
    const s = await boot()
    await s.write(keys.ctrlD, 80)
    await s.expectText(/Press Ctrl-D again to exit/i, 5000)
    await s.write(keys.ctrlD, 80)
    const code = await s.waitForExit(5000)
    expect(code).toBe(0)
  },
  30000,
)

test(
  "Esc clears a draft on the second press",
  async () => {
    const s = await boot()
    await s.write("draft text")
    await s.expectText("draft text", 5000)
    await s.write(keys.escape, 120)
    await s.expectText("Esc again to clear", 5000)
    expect(await s.snap()).toContain("draft text")
    await s.write(keys.escape, 120)
    const gone = await s.waitForGone("draft text", 5000)
    expect(gone).toBe(true)
    expect(s.proc.exitCode).toBeNull()
  },
  30000,
)

test(
  "double Esc on an empty prompt after a turn opens the rewind selector",
  async () => {
    await withTerminal({}, async s => {
      await s.expectText("? for shortcuts", 25000)
      await s.write("first turn")
      await s.expectText("first turn", 5000)
      await s.write(keys.enter)
      await s.expectText("Reply: first turn", 20000)
      await s.expectText("? for shortcuts", 10000)
      await s.write(keys.escape, 120)
      await s.write(keys.escape, 150)
      const screen = await s.expectText("Restore the code and/or conversation", 8000)
      expect(screen).toContain("Rewind")
      expect(screen).toContain("(current)")
    })
  },
  40000,
)
