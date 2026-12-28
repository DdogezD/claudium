// Real-terminal E2E harness: spawn the actual Claudium CLI inside a native PTY
// (Bun.Terminal), feed its output into @xterm/headless, and let tests assert on
// the user-visible screen, not on internal state. Each setup creates an
// isolated temp HOME / CLAUDE_CONFIG_DIR / project folder and a fake Anthropic
// API server, so tests never touch the real user's config or the network.

import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { Terminal } from "@xterm/headless"
import { FakeApiServer, sleep, type FakeApiRequest } from "./fakeApi"

export const projectRoot = resolve(import.meta.dir, "../..")
export const packageVersion: string = JSON.parse(
  readFileSync(join(projectRoot, "package.json"), "utf8"),
).version
const cliEntry = join(projectRoot, "src/entrypoints/cli.tsx")
const compiledBinary = join(projectRoot, "claudium-cli")

export const keys = {
  enter: "\r",
  escape: "\x1b",
  tab: "\t",
  ctrlC: "\x03",
  ctrlD: "\x04",
  ctrlT: "\x14",
  up: "\x1b[A",
  down: "\x1b[B",
  right: "\x1b[C",
  left: "\x1b[D",
  pageUp: "\x1b[5~",
  pageDown: "\x1b[6~",
  home: "\x1b[H",
  end: "\x1b[F",
  // Bracketed paste: how a real terminal sends pasted text or a path.
  paste: (text: string) => `\x1b[200~${text}\x1b[201~`,
  // SGR mouse press+release at a 0-based screen row/column.
  mouseClick: (row: number, col: number) =>
    `\x1b[<0;${col + 1};${row + 1}M\x1b[<0;${col + 1};${row + 1}m`,
}

export interface SkillSeed {
  name: string
  description?: string
}

export interface TerminalOptions {
  cols?: number
  rows?: number
  extraEnv?: Record<string, string>
  settings?: Record<string, unknown> | string
  skills?: SkillSeed[]
  seedConfig?: Record<string, unknown>
  // Runs inside the isolated temp root after config/skills are written and
  // before the CLI spawns, so tests can pre-seed state the CLI reads at startup.
  seed?: (ctx: { root: string; home: string; cfg: string; proj: string }) => void
  // false (default): bun --preload <preload> src/entrypoints/cli.tsx
  // true: the compiled ./claudium-cli binary (or set CLAUDIUM_TERMINAL_BINARY=1)
  useBinary?: boolean
  // Extra CLI arguments (e.g. ["-r", sessionId]) appended after the entrypoint.
  args?: string[]
  // Extra bun runtime flags (e.g. ["--cpu-prof"]) placed before the entrypoint.
  bunArgs?: string[]
}

export interface CellAttrs {
  char: string
  fg: number
  fgMode: number
  bg: number
  bgMode: number
  bold: boolean
  dim: boolean
  inverse: boolean
  width: number
}

// Plain `bun src/entrypoints/cli.tsx` needs the build-time MACRO global that
// the compile script injects. Keep it in sync with package.json's version.
const preloadSource = `(globalThis as any).MACRO = ${JSON.stringify({
  VERSION: packageVersion,
  BUILD_TIME: "test",
  PACKAGE_URL: "claudium",
  VERSION_CHANGELOG: "",
})}\n`

export async function setupTerminal(options: TerminalOptions = {}) {
  const cols = options.cols ?? 100
  const rows = options.rows ?? 30
  const useBinary = options.useBinary ?? process.env.CLAUDIUM_TERMINAL_BINARY === "1"
  if (useBinary && !existsSync(compiledBinary)) {
    throw new Error(`Compiled CLI binary not found at ${compiledBinary}`)
  }

  const root = mkdtempSync(join(tmpdir(), "claudium-term-"))
  const home = join(root, "home")
  const cfg = join(root, "cfg")
  const proj = join(root, "proj")
  mkdirSync(home, { recursive: true })
  mkdirSync(cfg, { recursive: true })
  mkdirSync(proj, { recursive: true })
  mkdirSync(join(cfg, "skills"), { recursive: true })

  // Seed only the state that skips onboarding/trust; everything written by the
  // CLI stays inside this temp root because HOME and CLAUDE_CONFIG_DIR point here.
  const config = {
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
    ...(options.seedConfig ?? {}),
  }
  writeFileSync(join(cfg, ".claude.json"), JSON.stringify(config, null, 2))
  if (options.settings !== undefined) {
    const settingsText =
      typeof options.settings === "string"
        ? options.settings
        : JSON.stringify(options.settings, null, 2)
    writeFileSync(join(cfg, "settings.json"), settingsText)
  }
  for (const skill of options.skills ?? []) {
    const dir = join(cfg, "skills", skill.name)
    mkdirSync(dir, { recursive: true })
    const description = skill.description ?? `${skill.name} for terminal tests`
    writeFileSync(
      join(dir, "SKILL.md"),
      `---\nname: ${skill.name}\ndescription: ${description}\n---\nBody for ${skill.name}.\n`,
    )
  }

  options.seed?.({ root, home, cfg, proj })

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
    ...(options.extraEnv ?? {}),
  }

  const term = new Terminal({ cols, rows, allowProposedApi: true })
  term.onData(() => {})
  const decoder = new TextDecoder()
  let raw = ""
  const rawChunks: Uint8Array[] = []
  let rawByteLength = 0
  const pty = new Bun.Terminal({
    cols,
    rows,
    data(_terminal: any, data: Uint8Array) {
      const chunk = new Uint8Array(data)
      rawChunks.push(chunk)
      rawByteLength += chunk.byteLength
      const text = decoder.decode(data, { stream: true })
      raw += text
      term.write(text)
    },
  })

  let command: string[]
  if (useBinary) {
    command = [compiledBinary, ...(options.args ?? [])]
  } else {
    const preload = join(root, "preload.ts")
    writeFileSync(preload, preloadSource)
    command = [
      process.execPath,
      ...(options.bunArgs ?? []),
      "--preload",
      preload,
      cliEntry,
      ...(options.args ?? []),
    ]
  }
  const proc = Bun.spawn(command, { cwd: proj, env, terminal: pty })

  const snapshot = async (): Promise<string> => {
    // xterm parses writes asynchronously; let a few turns drain before reading.
    for (let i = 0; i < 4; i++) await sleep(12)
    const buffer = term.buffer.active
    const lines: string[] = []
    for (let row = 0; row < term.rows; row++) {
      lines.push(buffer.getLine(row)?.translateToString(true) ?? "")
    }
    return lines.join("\n")
  }

  const waitFor = async (needle: string | RegExp, timeoutMs = 15000): Promise<string | null> => {
    const deadline = Date.now() + timeoutMs
    while (Date.now() < deadline) {
      const screen = await snapshot()
      const found = typeof needle === "string" ? screen.includes(needle) : needle.test(screen)
      if (found) return screen
      await sleep(50)
    }
    return null
  }

  const expectText = async (needle: string | RegExp, timeoutMs = 15000): Promise<string> => {
    const screen = await waitFor(needle, timeoutMs)
    if (screen === null) {
      throw new Error(
        `Timed out waiting for ${typeof needle === "string" ? JSON.stringify(needle) : needle}\n` +
          `--- screen ---\n${await snapshot()}\n--- raw tail ---\n${raw.slice(-2000)}`,
      )
    }
    return screen
  }

  const waitForGone = async (needle: string | RegExp, timeoutMs = 5000): Promise<boolean> => {
    const deadline = Date.now() + timeoutMs
    while (Date.now() < deadline) {
      const screen = await snapshot()
      const found = typeof needle === "string" ? screen.includes(needle) : needle.test(screen)
      if (!found) return true
      await sleep(50)
    }
    return false
  }

  const waitForRequest = async (
    predicate: (request: FakeApiRequest) => boolean,
    timeoutMs = 15000,
  ): Promise<FakeApiRequest> => {
    const deadline = Date.now() + timeoutMs
    while (Date.now() < deadline) {
      const found = server.requests.find(predicate)
      if (found) return found
      await sleep(30)
    }
    throw new Error(
      `Timed out waiting for matching API request; saw ${server.requests.length} request(s)`,
    )
  }

  const write = async (text: string, pauseMs = 70): Promise<void> => {
    pty.write(text)
    await sleep(pauseMs)
  }

  const resize = async (nextCols: number, nextRows: number, pauseMs = 100): Promise<void> => {
    term.resize(nextCols, nextRows)
    pty.resize(nextCols, nextRows)
    await sleep(pauseMs)
  }

  // Raw PTY bytes, kept apart from the decoded `raw` string so tests can
  // assert exact escape sequences (Sixel, Kitty APC, iTerm2 OSC 1337) that
  // arrived during a specific window of the session.
  const rawByteOffset = (): number => rawByteLength

  const rawBytesSince = (offset = 0): Buffer => {
    const out = Buffer.alloc(Math.max(0, rawByteLength - offset))
    let written = 0
    let consumed = 0
    for (const chunk of rawChunks) {
      if (consumed + chunk.byteLength <= offset) {
        consumed += chunk.byteLength
        continue
      }
      const slice = chunk.subarray(Math.max(0, offset - consumed))
      out.set(slice, written)
      written += slice.byteLength
      consumed += chunk.byteLength
    }
    return out.subarray(0, written)
  }

  const rawBytes = (): Buffer => rawBytesSince(0)

  const waitForRaw = async (
    needle: string | RegExp,
    timeoutMs = 10000,
    offset = 0,
  ): Promise<string> => {
    const deadline = Date.now() + timeoutMs
    while (Date.now() < deadline) {
      const text = rawBytesSince(offset).toString("latin1")
      if (typeof needle === "string" ? text.includes(needle) : needle.test(text)) {
        return text
      }
      await sleep(20)
    }
    const tail = rawBytesSince(offset).toString("latin1").slice(-600)
    throw new Error(
      `Timed out waiting for ${typeof needle === "string" ? JSON.stringify(needle) : needle} in raw PTY bytes\n` +
        `--- raw bytes tail (latin1) ---\n${JSON.stringify(tail)}`,
    )
  }

  const lineText = (row: number): string =>
    term.buffer.active.getLine(row)?.translateToString(true) ?? ""

  const findRow = (needle: string | RegExp): number => {
    for (let row = 0; row < term.rows; row++) {
      const line = lineText(row)
      if (typeof needle === "string" ? line.includes(needle) : needle.test(line)) return row
    }
    return -1
  }

  const cellAttrs = (row: number, col: number): CellAttrs | null => {
    const cell = term.buffer.active.getLine(row)?.getCell(col)
    if (!cell) return null
    return {
      char: cell.getChars(),
      fg: cell.getFgColor(),
      fgMode: cell.getFgColorMode(),
      bg: cell.getBgColor(),
      bgMode: cell.getBgColorMode(),
      bold: cell.isBold(),
      dim: cell.isDim(),
      inverse: cell.isInverse(),
      width: cell.getWidth(),
    }
  }

  // Map a display fragment to its start/end cell columns. A terminal buffer
  // keeps wide (CJK) characters in one cell plus a zero-width spacer cell, so
  // JavaScript string indices from translateToString() are not screen columns
  // on rows that contain wide characters.
  const findCellText = (
    row: number,
    fragment: string,
  ): { col: number; endCol: number } | null => {
    let text = ""
    const cols: number[] = []
    const widths: number[] = []
    for (let col = 0; col < term.cols; col++) {
      const cell = cellAttrs(row, col)
      if (!cell || cell.width === 0) continue
      const chars = cell.char
      if (!chars) continue
      for (let i = 0; i < chars.length; i++) {
        text += chars[i]
        cols.push(col)
        widths.push(cell.width)
      }
    }
    const index = text.indexOf(fragment)
    if (index < 0) return null
    const last = index + fragment.length - 1
    return {
      col: cols[index]!,
      endCol: cols[last]! + Math.max(1, widths[last]!),
    }
  }

  const cellAtText = async (
    fragment: string,
    timeoutMs = 10000,
  ): Promise<{ row: number; col: number; attrs: CellAttrs }> => {
    await expectText(fragment, timeoutMs)
    for (let row = 0; row < term.rows; row++) {
      const found = findCellText(row, fragment)
      if (found) {
        const attrs = cellAttrs(row, found.col)
        if (attrs) return { row, col: found.col, attrs }
      }
    }
    throw new Error(`Text ${JSON.stringify(fragment)} not found in current screen cells`)
  }

  const clickOnText = async (fragment: string, timeoutMs = 10000): Promise<void> => {
    await expectText(fragment, timeoutMs)
    for (let row = 0; row < term.rows; row++) {
      const found = findCellText(row, fragment)
      if (found) {
        const targetCol = found.col + Math.floor((found.endCol - found.col) / 2)
        pty.write(keys.mouseClick(row, targetCol))
        await sleep(120)
        return
      }
    }
    throw new Error(`Text ${JSON.stringify(fragment)} not found for click`)
  }

  const waitForExit = async (timeoutMs = 5000): Promise<number | null> => {
    const outcome = await Promise.race([
      proc.exited,
      sleep(timeoutMs).then(() => "timeout" as const),
    ])
    return outcome === "timeout" ? null : outcome
  }

  let closed = false
  const shutdown = async (): Promise<void> => {
    if (closed) return
    closed = true
    try {
      proc.kill()
    } catch {}
    const exitedGracefully = await Promise.race([
      proc.exited.then(() => true),
      sleep(800).then(() => false),
    ])
    if (!exitedGracefully) {
      try {
        proc.kill("SIGKILL")
      } catch {}
      await Promise.race([proc.exited, sleep(800)]).catch(() => {})
    }
    try {
      pty.close()
    } catch {}
    try {
      term.dispose()
    } catch {}
    try {
      server.stop()
    } catch {}
    await rm(root, { recursive: true, force: true }).catch(() => {})
  }

  return {
    root,
    home,
    cfg,
    proj,
    server,
    term,
    pty,
    proc,
    version: packageVersion,
    get raw(): string {
      return raw
    },
    rawByteOffset,
    rawBytes,
    rawBytesSince,
    waitForRaw,
    get cols(): number {
      return term.cols
    },
    get rows(): number {
      return term.rows
    },
    requests: server.requests,
    abortCounts: server.abortCounts,
    snap: snapshot,
    waitFor,
    expectText,
    waitForGone,
    waitForRequest,
    write,
    resize,
    waitForExit,
    shutdown,
    lineText,
    findRow,
    cellAttrs,
    cellAtText,
    clickOnText,
  }
}

export type TerminalSession = Awaited<ReturnType<typeof setupTerminal>>

// Run a test body against a fresh terminal session and always tear it down.
export async function withTerminal<T>(
  options: TerminalOptions,
  fn: (session: TerminalSession) => Promise<T>,
): Promise<T> {
  const session = await setupTerminal(options)
  try {
    return await fn(session)
  } finally {
    await session.shutdown()
  }
}
