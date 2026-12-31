// End-to-end persistence checks driven through the real CLI in a native PTY.
// Unlike tests/terminal/harness.ts, this file keeps one temp HOME/CLAUDE_CONFIG_DIR
// and fake API server alive across process restarts so crash/kill/exit resume
// behavior can be verified from the rendered screen and transcript on disk.

import { afterEach, expect, test } from "bun:test"
import { randomUUID } from "node:crypto"
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs"
import { rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Terminal } from "@xterm/headless"
import { FakeApiServer, sleep } from "./terminal/fakeApi"
import { keys, packageVersion, projectRoot } from "./terminal/harness"

const cliEntry = join(projectRoot, "src/entrypoints/cli.tsx")
const preloadSource = `(globalThis as any).MACRO = ${JSON.stringify({
  VERSION: packageVersion,
  BUILD_TIME: "test",
  PACKAGE_URL: "claudium",
  VERSION_CHANGELOG: "",
})}\n`

type CliProcess = {
  proc: ReturnType<typeof Bun.spawn>
  write: (text: string, pauseMs?: number) => Promise<void>
  snap: () => Promise<string>
  expectText: (needle: string | RegExp, timeoutMs?: number) => Promise<string>
  waitForExit: (timeoutMs?: number) => Promise<number | null>
  kill: (signal?: NodeJS.Signals) => Promise<void>
  cleanup: () => Promise<void>
}

type TestEnvironment = {
  root: string
  cfg: string
  proj: string
  server: FakeApiServer
  spawn: (args: string[]) => CliProcess
  cleanup: () => Promise<void>
}

let activeEnv: TestEnvironment | null = null

afterEach(async () => {
  if (activeEnv) {
    await activeEnv.cleanup()
    activeEnv = null
  }
})

function createEnvironment(): TestEnvironment {
  const cols = 100
  const rows = 30
  const root = mkdtempSync(join(tmpdir(), "claudium-goal-resume-"))
  const home = join(root, "home")
  const cfg = join(root, "cfg")
  const proj = join(root, "proj")
  mkdirSync(home, { recursive: true })
  mkdirSync(cfg, { recursive: true })
  mkdirSync(proj, { recursive: true })
  mkdirSync(join(cfg, "skills"), { recursive: true })

  writeFileSync(
    join(cfg, ".claude.json"),
    JSON.stringify(
      {
        hasCompletedOnboarding: true,
        theme: "dark",
        numStartups: 1,
        autoUpdates: false,
        installMethod: "unknown",
        officialMarketplaceAutoInstallAttempted: true,
        officialMarketplaceAutoInstalled: true,
        projects: {
          [proj]: { hasTrustDialogAccepted: true, allowedTools: [], history: [] },
        },
      },
      null,
      2,
    ),
  )

  const server = new FakeApiServer()
  const env: Record<string, string> = {
    PATH: process.env.PATH ?? "",
    HOME: home,
    CLAUDE_CONFIG_DIR: cfg,
    TERM: "xterm-256color",
    COLORTERM: "truecolor",
    LANG: "C.UTF-8",
    ANTHROPIC_BASE_URL: server.url,
    ANTHROPIC_AUTH_TOKEN: "test-token",
    ANTHROPIC_MODEL: "fixture-model",
    DISABLE_TELEMETRY: "1",
    DISABLE_ERROR_REPORTING: "1",
    DISABLE_AUTOUPDATER: "1",
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
    IS_DEMO: "1",
    CLAUBBIT: "1",
    CLAUDE_CODE_DISABLE_OFFICIAL_MARKETPLACE_AUTOINSTALL: "1",
  }

  const preload = join(root, "preload.ts")
  writeFileSync(preload, preloadSource)
  const processes = new Set<CliProcess>()

  const spawn = (args: string[]): CliProcess => {
    const term = new Terminal({ cols, rows, allowProposedApi: true })
    term.onData(() => {})
    const decoder = new TextDecoder()
    let raw = ""
    const pty = new Bun.Terminal({
      cols,
      rows,
      data(_terminal: any, data: Uint8Array) {
        const text = decoder.decode(data, { stream: true })
        raw += text
        term.write(text)
      },
    })
    const proc = Bun.spawn(
      [process.execPath, "--preload", preload, cliEntry, ...args],
      { cwd: proj, env, terminal: pty },
    )

    let pipesClosed = false
    const closePipes = () => {
      if (pipesClosed) return
      pipesClosed = true
      try {
        pty.close()
      } catch {}
      try {
        term.dispose()
      } catch {}
    }

    const snap = async (): Promise<string> => {
      for (let i = 0; i < 4; i++) await sleep(12)
      const buffer = term.buffer.active
      const lines: string[] = []
      for (let row = 0; row < term.rows; row++) {
        lines.push(buffer.getLine(row)?.translateToString(true) ?? "")
      }
      return lines.join("\n")
    }

    const expectText = async (
      needle: string | RegExp,
      timeoutMs = 15000,
    ): Promise<string> => {
      const deadline = Date.now() + timeoutMs
      while (Date.now() < deadline) {
        const screen = await snap()
        const found =
          typeof needle === "string" ? screen.includes(needle) : needle.test(screen)
        if (found) return screen
        await sleep(50)
      }
      throw new Error(
        `Timed out waiting for ${
          typeof needle === "string" ? JSON.stringify(needle) : needle
        }\n--- screen ---\n${await snap()}\n--- raw tail ---\n${raw.slice(-2000)}`,
      )
    }

    const write = async (text: string, pauseMs = 70): Promise<void> => {
      pty.write(text)
      await sleep(pauseMs)
    }

    const waitForExit = async (timeoutMs = 5000): Promise<number | null> => {
      const outcome = await Promise.race([
        proc.exited,
        sleep(timeoutMs).then(() => "timeout" as const),
      ])
      return outcome === "timeout" ? null : outcome
    }

    const kill = async (signal: NodeJS.Signals = "SIGKILL"): Promise<void> => {
      if (proc.exitCode === null) {
        try {
          proc.kill(signal)
        } catch {}
        await Promise.race([proc.exited, sleep(2000)]).catch(() => {})
      }
      closePipes()
    }

    const cleanup = async (): Promise<void> => {
      if (proc.exitCode === null) {
        try {
          proc.kill()
        } catch {}
        const graceful = await Promise.race([
          proc.exited.then(() => true),
          sleep(800).then(() => false),
        ])
        if (!graceful) {
          try {
            proc.kill("SIGKILL")
          } catch {}
          await Promise.race([proc.exited, sleep(800)]).catch(() => {})
        }
      }
      closePipes()
    }

    const handle: CliProcess = {
      proc,
      write,
      snap,
      expectText,
      waitForExit,
      kill,
      cleanup,
    }
    processes.add(handle)
    return handle
  }

  const cleanup = async (): Promise<void> => {
    for (const proc of processes) {
      await proc.cleanup()
    }
    processes.clear()
    try {
      server.stop()
    } catch {}
    await rm(root, { recursive: true, force: true }).catch(() => {})
  }

  return { root, cfg, proj, server, spawn, cleanup }
}

async function boot(proc: CliProcess, expectShortcuts = true): Promise<void> {
  if (expectShortcuts) {
    await proc.expectText("? for shortcuts", 25000)
  } else {
    // Resumed sessions in plan mode (or with an active goal) replace the
    // default "? for shortcuts" hint with the mode/goal footer, so wait for
    // the splash and prompt instead.
    await proc.expectText("Claudium v", 25000)
  }
  await proc.expectText("❯", 10000)
}

async function runCommand(proc: CliProcess, command: string): Promise<void> {
  await proc.write(command, 120)
  await sleep(220)
  await proc.write(keys.escape, 80)
  await proc.write(keys.enter, 100)
}

function findTranscriptFiles(dir: string): string[] {
  if (!existsSync(dir)) return []
  const found: string[] = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) found.push(...findTranscriptFiles(path))
    else if (entry.name.endsWith(".jsonl")) found.push(path)
  }
  return found
}

function findTranscript(env: TestEnvironment, sessionId: string): string | null {
  return (
    findTranscriptFiles(join(env.cfg, "projects")).find(path =>
      path.endsWith(`${sessionId}.jsonl`),
    ) ?? null
  )
}

function transcriptEntries(path: string): Array<Record<string, any>> {
  if (!existsSync(path)) return []
  return readFileSync(path, "utf8")
    .trim()
    .split("\n")
    .filter(Boolean)
    .flatMap(line => {
      try {
        return [JSON.parse(line)]
      } catch {
        return []
      }
    })
}

async function waitForMetadata(
  env: TestEnvironment,
  sessionId: string,
  timeoutMs = 20000,
): Promise<Array<Record<string, any>>> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const path = findTranscript(env, sessionId)
    if (path) {
      const entries = transcriptEntries(path)
      const goal = entries
        .filter(e => e.type === "goal-state" && e.goal)
        .at(-1)?.goal
      const permission = entries
        .filter(e => e.type === "permission-mode")
        .at(-1)
      if (
        goal?.condition === "All tests pass" &&
        goal?.status === "paused" &&
        permission?.mode === "plan"
      ) {
        return entries
      }
    }
    await sleep(100)
  }
  const path = findTranscript(env, sessionId)
  throw new Error(
    `Timed out waiting for goal-state + plan permission metadata; transcript=${path}\n${
      path ? JSON.stringify(transcriptEntries(path), null, 2) : "(missing)"
    }`,
  )
}

async function startGoalAndPlan(
  env: TestEnvironment,
  sessionId: string,
): Promise<CliProcess> {
  const proc = env.spawn(["--session-id", sessionId])
  await boot(proc)
  await runCommand(proc, "/goal All tests pass")
  await proc.expectText("Goal: All tests pass", 20000)
  await runCommand(proc, "/plan")
  await proc.expectText("plan mode on", 10000)
  await waitForMetadata(env, sessionId)
  return proc
}

async function exitCleanly(proc: CliProcess): Promise<void> {
  await proc.write(keys.ctrlC, 80)
  await proc.expectText(/Press Ctrl-C again to exit/i, 5000)
  await proc.write(keys.ctrlC, 80)
  expect(await proc.waitForExit(5000)).toBe(0)
}

test(
  "SIGKILL then -r restores the goal as paused and plan mode footer",
  async () => {
    const env = createEnvironment()
    activeEnv = env
    const sessionId = randomUUID()
    const first = await startGoalAndPlan(env, sessionId)

    const saved = await waitForMetadata(env, sessionId)
    expect(
      saved.some(
        e =>
          e.type === "permission-mode" &&
          e.mode === "plan" &&
          e.sessionId === sessionId,
      ),
    ).toBe(true)
    expect(
      saved.some(
        e =>
          e.type === "goal-state" &&
          e.goal?.condition === "All tests pass" &&
          e.goal?.status === "active" &&
          e.sessionId === sessionId,
      ),
    ).toBe(true)

    await first.kill("SIGKILL")

    const resumed = env.spawn(["-r", sessionId])
    await boot(resumed, false)
    // A restored goal cannot run on its own in the resumed session, so it
    // comes back paused instead of active/idle.
    await resumed.expectText("goal paused", 10000)
    const screen = await resumed.expectText("plan mode on", 10000)
    expect(screen).toContain("goal paused")
    expect(screen).not.toContain("Goal: All tests pass")
    await exitCleanly(resumed)
  },
  90000,
)

test(
  "normal exit then -r restores the goal as paused and plan mode footer",
  async () => {
    const env = createEnvironment()
    activeEnv = env
    const sessionId = randomUUID()
    const first = await startGoalAndPlan(env, sessionId)
    await exitCleanly(first)

    const resumed = env.spawn(["-r", sessionId])
    await boot(resumed, false)
    await resumed.expectText("goal paused", 10000)
    await resumed.expectText("plan mode on", 10000)
    await exitCleanly(resumed)
  },
  90000,
)

test(
  "--fork-session does not restore goal state or plan mode",
  async () => {
    const env = createEnvironment()
    activeEnv = env
    const sessionId = randomUUID()
    const first = await startGoalAndPlan(env, sessionId)
    await exitCleanly(first)

    const fork = env.spawn(["-r", sessionId, "--fork-session"])
    await boot(fork)
    await fork.expectText("manual approval on", 10000)
    await sleep(300)
    const screen = await fork.snap()
    expect(screen).not.toContain("Goal:")
    expect(screen).not.toContain("Goal: All tests pass")
    expect(screen).not.toContain("goal paused")
    expect(screen).not.toContain("plan mode on")
    await exitCleanly(fork)
  },
  90000,
)
