// Slash commands and dialogs driven through the real CLI in a PTY.
import { afterEach, expect, test } from "bun:test"
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { sleep } from "./fakeApi"
import { keys, packageVersion, setupTerminal, type TerminalSession } from "./harness"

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

// Seeded tasks replace the "? for shortcuts" footer hint with "ctrl+t to show
// tasks" as soon as they load, so accept either hint while booting.
async function bootWithTasks(options: Parameters<typeof setupTerminal>[0] = {}) {
  const session = await setupTerminal(options)
  active = session
  await session.expectText(/for shortcuts|ctrl\+t to show tasks/, 25000)
  await session.expectText("❯", 10000)
  return session
}

// Esc closes the autocomplete dropdown (if open) without discarding the input,
// so Enter reliably submits the typed command instead of accepting a suggestion.
async function runCommand(s: TerminalSession, command: string) {
  await s.write(command, 120)
  await sleep(220)
  await s.write(keys.escape, 80)
  await s.write(keys.enter, 100)
}

const inputLine = (screen: string) =>
  screen.split("\n").findLast(line => line.startsWith("❯"))?.trimEnd()

test(
  "/compact carries original wording that the generated summary did not include",
  async () => {
    const s = await boot()
    const original = "Keep the literal spelling: colour."
    await s.write(original)
    await s.write(keys.enter)
    await s.expectText(`Reply: ${original}`, 10000)
    await s.expectText("? for shortcuts", 5000)

    await runCommand(s, "/compact")
    await s.expectText(/Conversation compacted|Compacted \(/, 15000)
    await s.expectText("? for shortcuts", 5000)
    const followUp = "Check the preserved wording"
    await s.write(followUp)
    await s.write(keys.enter)
    const request = await s.waitForRequest(request =>
      request.body?.stream === true && JSON.stringify(request.body.messages.at(-1)).includes(followUp),
    )
    const sent = JSON.stringify(request.body.messages)
    expect(sent).toContain("Selected earlier conversation excerpts")
    expect(sent).toContain(JSON.stringify(`Earlier user message: ${JSON.stringify(original)}`).slice(1, -1))
    expect(sent).toContain(JSON.stringify(`Assistant reply: ${JSON.stringify(`Reply: ${original}`)}`).slice(1, -1))
    expect(sent).toContain("Fixture compact summary.")
  },
  40000,
)

test(
  "autocomplete filters commands, changes the selected row and completes with Tab",
  async () => {
    const s = await boot()
    await s.write("/he", 150)
    const screen = await s.expectText("Show help and available commands", 8000)
    expect(screen).toContain("/help")
    expect(screen).toContain("/theme")
    expect(screen).toContain("Change the theme")

    const selected = async (fragment: string) => {
      await s.expectText(fragment, 5000)
      const row = s.findRow(fragment)
      const cell = s.cellAttrs(row, s.lineText(row).indexOf(fragment))
      expect(cell).not.toBeNull()
      return cell!
    }
    const helpBefore = await selected("/help")
    const themeBefore = await selected("/theme")
    // The selected entry is highlighted (different foreground) from the others.
    expect(helpBefore.fg).not.toBe(themeBefore.fg)

    await s.write(keys.down, 150)
    const helpAfter = await selected("/help")
    const themeAfter = await selected("/theme")
    expect(themeAfter.fg).toBe(helpBefore.fg)
    expect(helpAfter.fg).toBe(themeBefore.fg)

    await s.write(keys.tab, 150)
    const completed = await s.snap()
    expect(completed).toContain("/theme")
    expect(completed).not.toContain("Show help and available commands")
    await s.write(keys.escape, 120)
    expect(s.proc.exitCode).toBeNull()
  },
  30000,
)

test(
  "/help opens tabs, switches with Tab and closes with Esc",
  async () => {
    const s = await boot()
    await runCommand(s, "/help")
    const screen = await s.expectText(`Claudium v${packageVersion}`, 10000)
    expect(screen).toContain("general")
    expect(screen).toContain("commands")
    expect(screen).toContain("Shortcuts")
    expect(screen).toContain("For more help:")

    await s.write(keys.tab, 150)
    await s.expectText("Browse default commands:", 8000)
    await s.write(keys.escape, 120)
    await s.expectText("Help dialog dismissed", 8000)
  },
  30000,
)

test(
  "/model shows the profile summary",
  async () => {
    const s = await boot()
    await runCommand(s, "/model")
    const screen = await s.expectText("Subagent model:", 10000)
    expect(screen).toContain("Model:")
    expect(screen).toContain("Advisor model:")
    expect(screen).toContain("Run /model")
  },
  30000,
)

test(
  "/model <id> validates against the API and switches the model",
  async () => {
    const s = await boot()
    await runCommand(s, "/model other-valid")
    await s.expectText("Set model to other-valid", 10000)
    const validation = s.requests.find(
      request => !request.body?.stream && request.body?.model === "other-valid",
    )
    expect(validation).toBeDefined()
    expect(validation!.body.max_tokens).toBe(1)
    expect(JSON.stringify(validation!.body.messages)).toContain("Hi")
  },
  30000,
)

test(
  "/model <id> reports an unknown model from the API",
  async () => {
    const s = await boot()
    await runCommand(s, "/model bad-model")
    await s.expectText("Model 'bad-model' not found", 10000)
    expect(s.proc.exitCode).toBeNull()
  },
  30000,
)

test(
  "/model <id> validation shows progress and can be cancelled with Esc",
  async () => {
    const s = await boot()
    await runCommand(s, "/model slow-model")
    await s.expectText("Validating slow-model", 10000)
    const screen = await s.expectText("Validating slow-model", 10000)
    expect(screen).toContain("esc")
    await s.waitForRequest(
      request => !request.body?.stream && request.body?.model === "slow-model",
      5000,
    )
    // The validation row is padded with blank rows above and below and is not
    // pinned flush against the bottom of the terminal.
    await sleep(120)
    const validatingRow = s.findRow("Validating slow-model")
    expect(validatingRow).toBeGreaterThan(0)
    expect(validatingRow).toBeLessThan(s.rows - 2)
    expect(s.lineText(validatingRow - 1).trim()).toBe("")
    expect(s.lineText(validatingRow + 1).trim()).toBe("")
    expect(s.lineText(validatingRow + 2).trim()).toBe("")
    await s.write(keys.escape, 120)
    await s.expectText("Model switch cancelled.", 8000)
    const deadline = Date.now() + 5000
    while (s.abortCounts.value === 0 && Date.now() < deadline) await sleep(50)
    expect(s.abortCounts.value).toBeGreaterThan(0)
    expect(s.proc.exitCode).toBeNull()
  },
  30000,
)

test(
  "/model <id> respects the availableModels allowlist",
  async () => {
    const s = await boot({ settings: { availableModels: ["fixture-model"] } })
    await runCommand(s, "/model not-allowed")
    await s.expectText(
      "Model 'not-allowed' is not available. Your organization restricts model selection.",
      10000,
    )
    expect(s.proc.exitCode).toBeNull()
  },
  30000,
)

test(
  "/config shows settings, filters and closes with Esc",
  async () => {
    const s = await boot()
    await runCommand(s, "/config")
    const screen = await s.expectText("Search settings", 10000)
    expect(screen).toContain("Status")
    expect(screen).toContain("Config")
    expect(screen).toContain("Auto-compact")
    await s.write(keys.escape, 120)
    await s.expectText("Config dialog dismissed", 8000)
  },
  30000,
)

test(
  "/skills lists user and bundled skills and filters as you type",
  async () => {
    const s = await boot({ skills: [{ name: "demo-skill", description: "Demo skill" }] })
    await runCommand(s, "/skills")
    const screen = await s.expectText("Filter: Type to search skills", 10000)
    expect(screen).toContain("5 skills")
    expect(screen).toContain("User skills")
    expect(screen).toContain("demo-skill")
    expect(screen).toContain("Bundled skills (built-in)")
    expect(screen).toContain("batch")
    expect(screen).toContain("debug")
    expect(screen).toContain("simplify")
    expect(screen).toContain("update-config")

    await s.write("demo", 150)
    const filtered = await s.expectText("Filter: demo", 8000)
    expect(filtered).toContain("1 skill")
    expect(filtered).toContain("demo-skill")
    expect(filtered).not.toContain("update-config")

    await s.write(keys.escape, 120)
    await s.expectText("Skills dialog dismissed", 8000)
  },
  30000,
)

test(
  "/tasks shows the empty state and closes with Esc",
  async () => {
    const s = await boot()
    await runCommand(s, "/tasks")
    const screen = await s.expectText("No tasks or goals", 10000)
    expect(screen).toContain("Tasks")
    await s.write(keys.escape, 120)
    await s.expectText("Tasks dialog dismissed", 8000)
  },
  30000,
)

test(
  "/export opens the dialog and cancels with Esc",
  async () => {
    const s = await boot()
    await runCommand(s, "/export")
    const screen = await s.expectText("Export Conversation", 10000)
    expect(screen).toContain("Select export method:")
    expect(screen).toContain("Copy to clipboard")
    expect(screen).toContain("Save to file")
    await s.write(keys.escape, 120)
    await s.expectText("Export cancelled", 8000)
  },
  30000,
)

test(
  "/export <file> writes the conversation to that file",
  async () => {
    const s = await boot()
    // Give the initial render a moment to settle before typing the prompt.
    await sleep(300)
    await s.write("export marker")
    await s.expectText("export marker", 5000)
    await s.write(keys.enter)
    await s.expectText("Reply: export marker", 20000)
    await sleep(300)
    await s.expectText("? for shortcuts", 10000)

    await runCommand(s, "/export out.txt")
    await s.expectText("Conversation exported to:", 15000)
    const outPath = join(s.proj, "out.txt")
    expect(existsSync(outPath)).toBe(true)
    const exported = readFileSync(outPath, "utf8")
    expect(exported).toContain("export marker")
    expect(exported).toContain("Reply: export marker")
  },
  35000,
)

test(
  "/theme picker cancels with Esc and applies a selection",
  async () => {
    const s = await boot()
    await runCommand(s, "/theme")
    const picker = await s.expectText("Dark mode", 10000)
    expect(picker).toContain("Light mode")
    await s.write(keys.escape, 120)
    await s.expectText("Theme picker dismissed", 8000)

    await runCommand(s, "/theme")
    await s.expectText("Dark mode", 10000)
    await s.write(keys.down, 120)
    await s.write(keys.enter, 120)
    await s.expectText("Theme set to light", 8000)
    const config = JSON.parse(readFileSync(join(s.cfg, ".claude.json"), "utf8"))
    expect(config.theme).toBe("light")
  },
  35000,
)

test(
  "/status shows session details and closes with Esc",
  async () => {
    const s = await boot()
    await runCommand(s, "/status")
    const screen = await s.expectText("Version:", 10000)
    expect(screen).toContain(packageVersion)
    expect(screen).toContain("Session name:")
    expect(screen).toContain("Session ID:")
    expect(screen).toContain("Anthropic base URL:")
    expect(screen).toContain("Setting sources:")
    await s.write(keys.escape, 120)
    await s.expectText("Status dialog dismissed", 8000)
  },
  30000,
)


test(
  "Esc pauses a running goal and restores the typed goal command",
  async () => {
    const s = await boot({ cols: 150, extraEnv: { ANTHROPIC_MODEL: "slow-model" } })

    await runCommand(s, "/goal Example criterion")
    await s.waitForRequest(
      request => request.body?.stream === true && JSON.stringify(request.body.messages).includes("Goal set: Example criterion"),
      10000,
    )
    await s.expectText("esc to interrupt", 5000)
    await s.write(keys.escape, 150)

    const deadline = Date.now() + 5000
    let restored = ""
    while (Date.now() < deadline) {
      const line = inputLine(await s.snap()) ?? ""
      if (/^❯\s+\/goal Example criterion$/.test(line)) {
        restored = line
        break
      }
      await sleep(50)
    }
    expect(restored).toMatch(/^❯\s+\/goal Example criterion$/)
    // The stopped goal is paused (resumable), never idle.
    await s.expectText("goal paused", 5000)
    expect(await s.waitForGone("goal running", 5000)).toBe(true)
    expect(await s.waitForGone("goal idle", 5000)).toBe(true)

    // The goal state was paused, not cleared.
    await s.write("\x15", 120)
    await runCommand(s, "/goal")
    await s.expectText("Status: paused (interrupted by user)", 8000)
  },
  45000,
)

test(
  "Esc pauses a goal resumed from the tasks menu without restoring a draft",
  async () => {
    const s = await boot({
      cols: 150,
      // Slow main model keeps the resumed run interruptible; the fast
      // subagent model lets the kickoff's goal check fail quickly.
      extraEnv: {
        ANTHROPIC_MODEL: "slow-model",
        ANTHROPIC_SMALL_FAST_MODEL: "fixture-model",
      },
    })

    await runCommand(s, "/goal Example criterion")
    await s.expectText("Goal set: Example criterion", 15000)
    // The kickoff turn ends and the checker cannot parse a verdict from the
    // fixture API, so the goal pauses instead of idling.
    await s.expectText("Goal paused: check unavailable", 30000)
    await s.expectText("goal paused", 5000)

    await runCommand(s, "/tasks")
    await s.expectText("r to resume", 8000)
    await s.write("r", 150)
    await s.waitForRequest(
      request => request.body?.stream === true && JSON.stringify(request.body.messages).includes("Goal resumed: Example criterion"),
      10000,
    )
    await s.expectText("esc to interrupt", 5000)
    await s.write(keys.escape, 150)
    await s.expectText("Interrupted", 8000)
    await s.expectText("goal paused", 5000)
    expect(await s.waitForGone("goal running", 5000)).toBe(true)
    // A resumed goal has no user-typed draft to restore.
    expect(inputLine(await s.snap())).toBe("❯")
  },
  60000,
)

test(
  "an active goal pauses when the completion check is unavailable",
  async () => {
    const listId = "terminal-layout-list"
    const tasks = [
      { id: "1", subject: "Write regression tests", status: "completed" },
      { id: "2", subject: "Update docs", status: "in_progress" },
      { id: "3", subject: "Ship it", status: "pending" },
    ]
    const s = await bootWithTasks({
      extraEnv: { CLAUDE_CODE_TASK_LIST_ID: listId },
      seed: ({ cfg }) => {
        const dir = join(cfg, "tasks", listId)
        mkdirSync(dir, { recursive: true })
        for (const task of tasks) {
          writeFileSync(
            join(dir, `${task.id}.json`),
            JSON.stringify({
              ...task,
              description: task.subject,
              blocks: [],
              blockedBy: [],
            }),
          )
        }
      },
    })
    await sleep(400)
    await s.write(keys.ctrlT, 250)
    await s.expectText("3 tasks (1 done, 1 in progress, 1 open)", 10000)
    await s.expectText("Write regression tests", 10000)

    await runCommand(s, "/goal All tests pass")
    await s.expectText("Goal set: All tests pass", 15000)
    // The fixture API cannot give the checker a parseable verdict, so the
    // goal cannot keep running: it pauses instead of showing idle.
    await s.expectText("Goal paused: check unavailable", 20000)
    await s.expectText("goal paused", 5000)
    expect(await s.waitForGone("goal running", 5000)).toBe(true)
    expect(await s.waitForGone("goal idle", 5000)).toBe(true)
    await sleep(200)

    // A paused goal has no active branch; the idle task list stands alone.
    const lines = (await s.snap()).split("\n")
    expect(lines.some(line => /⎿\s+Goal:/.test(line))).toBe(false)
    const headerRow = lines.findIndex(line =>
      line.includes("3 tasks (1 done, 1 in progress, 1 open)"),
    )
    const firstTaskRow = lines.findIndex(line =>
      line.includes("Write regression tests"),
    )
    const secondTaskRow = lines.findIndex(line => line.includes("Update docs"))
    const thirdTaskRow = lines.findIndex(line => line.includes("Ship it"))
    expect(headerRow).toBeGreaterThanOrEqual(0)
    expect(firstTaskRow).toBe(headerRow + 1)
    expect(secondTaskRow).toBe(firstTaskRow + 1)
    expect(thirdTaskRow).toBe(secondTaskRow + 1)
    expect(lines[headerRow]).toMatch(/^ {2}3 tasks/)
    expect(lines[firstTaskRow]).toMatch(/^ {2}\S+ Write regression tests/)
    expect(s.proc.exitCode).toBeNull()
  },
  55000,
)

test(
  "/goal while running nests the expanded task list and collapsed Next hint",
  async () => {
    const listId = "terminal-layout-spinner"
    const tasks = [
      { id: "1", subject: "Write regression tests", status: "completed" },
      { id: "2", subject: "Update docs", status: "in_progress" },
      { id: "3", subject: "Ship it", status: "pending" },
    ]
    const s = await bootWithTasks({
      extraEnv: {
        CLAUDE_CODE_TASK_LIST_ID: listId,
        // Slow main model holds the kickoff stream open while the goal is
        // running so the expanded task list stays visible.
        ANTHROPIC_MODEL: "slow-model",
      },
      seed: ({ cfg }) => {
        const dir = join(cfg, "tasks", listId)
        mkdirSync(dir, { recursive: true })
        for (const task of tasks) {
          writeFileSync(
            join(dir, `${task.id}.json`),
            JSON.stringify({
              ...task,
              description: task.subject,
              blocks: [],
              blockedBy: [],
            }),
          )
        }
      },
    })
    await sleep(400)
    await s.write(keys.ctrlT, 250)
    await s.expectText("3 tasks (1 done, 1 in progress, 1 open)", 10000)

    await runCommand(s, "/goal All tests pass")
    await s.expectText("Goal set: All tests pass", 15000)
    await s.expectText("Goal: All tests pass", 20000)
    await sleep(250)

    await s.write("SLOW_STREAM layout", 120)
    await s.expectText("SLOW_STREAM layout", 5000)
    await s.write(keys.enter, 100)
    await sleep(300)
    // Enter on the empty input runs the queued prompt now, interrupting the
    // held kickoff; send-now keeps the goal active.
    await s.write(keys.enter, 100)
    await s.waitForRequest(
      request =>
        request.body?.stream === true &&
        JSON.stringify(request.body).includes("SLOW_STREAM"),
      15000,
    )
    const running = await s.expectText("esc to interrupt", 10000)
    expect(running).toContain("goal running")
    await sleep(200)

    const lines = (await s.snap()).split("\n")
    const goalRow = lines.findIndex(
      line => line.includes("⎿") && line.includes("Goal: All tests pass"),
    )
    expect(goalRow).toBeGreaterThanOrEqual(0)
    expect(lines[goalRow]).toContain("⎿")
    expect(lines[goalRow]).toContain("Goal: All tests pass")
    // Task rows follow the goal row (the spinner verb above may also mention
    // the in-progress task subject, so search only below the goal).
    const taskRows = tasks.map(task =>
      lines.findIndex(
        (line, index) => index > goalRow && line.includes(task.subject),
      ),
    )
    for (const row of taskRows) {
      expect(row).toBeGreaterThan(goalRow)
    }
    expect(lines[goalRow]).toMatch(/^  ⎿\s+Goal: All tests pass/)
    expect(lines[taskRows[0]!]).toMatch(/^ {5}⎿\s+\S+ Write regression tests/)
    for (const row of taskRows.slice(1)) {
      expect(lines[row]).toMatch(/^ {8}[^\s⎿]/)
    }

    await s.write(keys.ctrlT, 250)
    const collapsed = (await s.expectText("Next: Ship it", 5000)).split("\n")
    const collapsedGoalRow = collapsed.findIndex(line =>
      /^  ⎿\s+Goal: All tests pass/.test(line),
    )
    expect(collapsedGoalRow).toBeGreaterThanOrEqual(0)
    expect(collapsed[collapsedGoalRow + 1]).toMatch(/^ {5}⎿\s+Next: Ship it/)

    await s.write(keys.ctrlC, 150)
    // Ctrl+C pauses the goal: it stays paused (resumable), never idle.
    await s.expectText("goal paused", 10000)
    expect(await s.waitForGone("goal running", 5000)).toBe(true)
    expect(await s.waitForGone("goal idle", 5000)).toBe(true)
    expect(s.proc.exitCode).toBeNull()
  },
  60000,
)
