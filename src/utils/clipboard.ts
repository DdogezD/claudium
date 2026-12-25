import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { unlinkSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFileNoThrowWithCwd } from './execFileNoThrow.js'
import { getPlatform } from './platform.js'
import { which, whichSync } from './which.js'

const CLIPBOARD_TIMEOUT_MS = 2000

// cscript.exe starts far faster than powershell.exe (~36ms vs ~230ms) and
// needs no profile/module loading, so it makes a much better long-lived
// clipboard reader. ActiveXObject("htmlfile") exposes window.clipboardData,
// the only built-in scriptable clipboard reader without .NET. Text is
// returned as UTF-16 code units in hex — Windows Script Host stdout encoding
// depends on the console code page, hex keeps CJK/emoji intact.
const SCRIPT_FILE_NAME = 'claudium-clipboard-reader.js'
// `htmlfile` is created lazily inside the loop so a transient COM failure
// can't crash the worker before it has even read the first request.
//
// getData throws "OpenClipboard failed" while another process holds the
// clipboard open — the common case right after a copy, when the user
// right-clicks promptly. Retry in-process (5×30ms) before reporting E so a
// fresh copy still pastes instead of silently dropping.
const SCRIPT_SOURCE = `var f = null;
while (true) {
  var line = WScript.StdIn.ReadLine();
  if (line === null || line === "QUIT") break;
  var t = null;
  var ok = false;
  for (var attempt = 0; attempt < 5; attempt++) {
    try {
      if (f === null) f = new ActiveXObject("htmlfile");
      t = f.parentWindow.clipboardData.getData("Text");
      ok = true;
      break;
    } catch (e) {
      f = null;
    }
    if (attempt < 4) WScript.Sleep(30);
  }
  if (!ok) {
    WScript.StdOut.WriteLine("E");
  } else if (t === null || t === undefined || t === "") {
    WScript.StdOut.WriteLine("N");
  } else {
    var out = "";
    for (var i = 0; i < t.length; i++) {
      out += ("0000" + t.charCodeAt(i).toString(16)).slice(-4);
    }
    WScript.StdOut.WriteLine("H" + out);
  }
}
`

// Fallback one-shot reader when cscript isn't available. PowerShell 5.1
// writes stdout in the console code page, so force UTF-8; Get-Clipboard -Raw
// can return $null on an empty clipboard and throws if the clipboard is
// momentarily locked — retry a few times before giving up.
const POWERSHELL_READ_SCRIPT =
  '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; ' +
  '$t = $null; ' +
  'for ($i = 0; $i -lt 5; $i++) { ' +
  '  try { $t = Get-Clipboard -Raw; break } catch { Start-Sleep -Milliseconds 30 } ' +
  '}; ' +
  'if ($null -ne $t) { [Console]::Out.Write($t) }'

type PendingRequest = {
  resolve: (value: string | null) => void
  // Reject on worker failure so the caller can retry with a fresh worker or
  // fall back to the one-shot PowerShell reader.
  reject: (reason: Error) => void
}

/** Per-request timeout: a wedged clipboard worker must not hang the paste. */
const CLIPBOARD_WORKER_TIMEOUT_MS = 1200

let worker: ChildProcessWithoutNullStreams | null = null
let workerStarting: Promise<ChildProcessWithoutNullStreams | null> | null =
  null
let workerPathPromise: Promise<string | null> | null = null
let workerScriptFile: string | null = null
let stdoutBuffer = ''
const pending: PendingRequest[] = []

function stopWorker(reason?: Error): void {
  const child = worker
  worker = null
  workerStarting = null
  stdoutBuffer = ''
  const inFlight = pending.splice(0)
  for (const request of inFlight) {
    // An unexpected worker exit/error must reject (not resolve null) so
    // readWindowsClipboard respawns or falls back to the one-shot reader —
    // resolving null here would look like an empty clipboard and silently
    // swallow the paste.
    request.reject(reason ?? new Error('clipboard worker stopped'))
  }
  if (!child) return
  child.removeAllListeners()
  try {
    child.stdin.end('QUIT\n')
  } catch {
    // already closed
  }
  try {
    child.kill()
  } catch {
    // already exited
  }
}

function decodeClipboardLine(line: string): string | null {
  if (!line.startsWith('H')) return null
  const hex = line.slice(1)
  let text = ''
  for (let i = 0; i + 4 <= hex.length; i += 4) {
    const code = parseInt(hex.slice(i, i + 4), 16)
    if (!Number.isNaN(code)) text += String.fromCharCode(code)
  }
  return text
}

/**
 * What the worker's reply line means:
 *  - "H…": success, returns decoded text
 *  - "N": clipboard is empty (not an error)
 *  - "E": the worker could not open the clipboard — retry/fall back
 */
export function interpretClipboardLine(
  line: string,
): { ok: true; text: string | null } | { ok: false } {
  if (line === 'E') return { ok: false }
  return { ok: true, text: decodeClipboardLine(line) }
}

function resolveWorkerScriptPath(): Promise<string | null> {
  if (workerPathPromise) return workerPathPromise
  workerPathPromise = (async () => {
    const filePath = join(tmpdir(), SCRIPT_FILE_NAME)
    try {
      await writeFile(filePath, SCRIPT_SOURCE, 'utf8')
    } catch {
      return null
    }
    workerScriptFile = filePath
    if (getPlatform() !== 'wsl') return filePath
    // cscript.exe is a Windows binary and can't resolve a WSL-only path.
    const converted = await execFileNoThrowWithCwd(
      'wslpath',
      ['-w', filePath],
      { timeout: 2000 },
    )
    return converted.code === 0 && converted.stdout.trim()
      ? converted.stdout.trim()
      : null
  })()
  return workerPathPromise
}

async function startWorker(): Promise<ChildProcessWithoutNullStreams | null> {
  if (worker && worker.exitCode === null) return worker
  if (workerStarting) return workerStarting
  workerStarting = (async () => {
    const exe = whichSync('cscript.exe') ?? whichSync('cscript')
    if (!exe) return null
    const scriptPath = await resolveWorkerScriptPath()
    if (!scriptPath) return null
    let child: ChildProcessWithoutNullStreams
    try {
      // //B suppresses the "script error" dialog: a fatal script error must
      // exit the worker (which the exit handler turns into a fallback) rather
      // than block on a modal the user can't dismiss from inside fullscreen.
      child = spawn(exe, ['//Nologo', '//B', scriptPath], {
        stdio: ['pipe', 'pipe', 'ignore'],
      })
    } catch {
      return null
    }
    worker = child
    stdoutBuffer = ''
    // Follow the parent process lifetime: keep the worker warm so every paste
    // after the first is a pipe round-trip, without pinning the process open.
    child.unref()
    ;(child.stdin as unknown as { unref?: () => void }).unref?.()
    ;(child.stdout as unknown as { unref?: () => void }).unref?.()
    child.stdin.on('error', () => {})
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (chunk: string) => {
      stdoutBuffer += chunk
      let newline = stdoutBuffer.indexOf('\n')
      while (newline >= 0) {
        const line = stdoutBuffer.slice(0, newline).replace(/\r$/, '')
        stdoutBuffer = stdoutBuffer.slice(newline + 1)
        const request = pending.shift()
        if (request) {
          const result = interpretClipboardLine(line)
          if (result.ok) request.resolve(result.text)
          else request.reject(new Error('clipboard worker could not read'))
        }
        newline = stdoutBuffer.indexOf('\n')
      }
    })
    child.on('error', () => {
      if (worker === child) stopWorker()
    })
    child.on('exit', () => {
      if (worker === child) stopWorker()
    })
    return child
  })()
  try {
    return await workerStarting
  } finally {
    workerStarting = null
  }
}

async function readWindowsClipboard(): Promise<string | null> {
  for (let attempt = 0; attempt < 2; attempt++) {
    const child = await startWorker()
    if (!child) break
    try {
      return await new Promise<string | null>((resolve, reject) => {
        const request: PendingRequest = { resolve, reject }
        const timer = setTimeout(() => {
          // A wedged worker must not hang the paste — kill it so the retry
          // gets a fresh process, and fall back to the one-shot reader if
          // the respawn also fails.
          const idx = pending.indexOf(request)
          if (idx >= 0) pending.splice(idx, 1)
          reject(new Error('clipboard worker timed out'))
          if (worker === child) stopWorker()
        }, CLIPBOARD_WORKER_TIMEOUT_MS)
        request.resolve = value => {
          clearTimeout(timer)
          resolve(value)
        }
        request.reject = reason => {
          clearTimeout(timer)
          reject(reason)
        }
        pending.push(request)
        try {
          child.stdin.write('GET\n')
        } catch {
          stopWorker(new Error('worker write failed'))
        }
      })
    } catch {
      // Worker exited or errored after the request was sent (or the write
      // failed). stopWorker() already cleared state, so attempt 1 respawns;
      // a second failure breaks out to the one-shot reader below.
    }
  }
  return readWindowsClipboardOnce()
}

async function readWindowsClipboardOnce(): Promise<string | null> {
  const result = await execFileNoThrowWithCwd(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-Command', POWERSHELL_READ_SCRIPT],
    { timeout: CLIPBOARD_TIMEOUT_MS },
  )
  if (result.code !== 0 || result.stdout.length === 0) return null
  return result.stdout
}

/**
 * Start the persistent clipboard reader ahead of the first paste. Only has an
 * effect on Windows/WSL, where reading the clipboard needs a subprocess;
 * calling this from fullscreen startup hides that startup latency.
 */
export function warmClipboardWorker(): void {
  if (process.env['SSH_CONNECTION']) return
  const platform = getPlatform()
  if (platform !== 'windows' && platform !== 'wsl') return
  void startWorker()
}

/**
 * Read plain text from the local system clipboard. Returns null when the
 * clipboard has no text, no native clipboard tool is available, or we are
 * over SSH (where the local clipboard is unreachable).
 */
export async function readClipboardText(): Promise<string | null> {
  if (process.env['SSH_CONNECTION']) return null

  const platform = getPlatform()

  if (platform === 'macos') {
    const result = await execFileNoThrowWithCwd('pbpaste', [], {
      timeout: CLIPBOARD_TIMEOUT_MS,
    })
    if (result.code !== 0 || result.stdout.length === 0) return null
    return result.stdout
  }

  if (platform === 'windows' || platform === 'wsl') {
    return readWindowsClipboard()
  }

  if (platform === 'linux') {
    const candidates: Array<[string, string[]]> = [
      ['wl-paste', ['--no-newline']],
      ['xclip', ['-selection', 'clipboard', '-o']],
      ['xsel', ['--clipboard', '--output']],
    ]
    for (const [command, args] of candidates) {
      if (!(await which(command))) continue
      const result = await execFileNoThrowWithCwd(command, args, {
        timeout: CLIPBOARD_TIMEOUT_MS,
      })
      if (result.code === 0 && result.stdout.length > 0) {
        return result.stdout
      }
    }
    return null
  }

  return null
}

function cleanup(): void {
  stopWorker()
  if (!workerScriptFile) return
  try {
    unlinkSync(workerScriptFile)
  } catch {
    // best-effort
  }
  workerScriptFile = null
}

process.once('exit', cleanup)

/** @internal test-only */
export function _resetClipboardWorkerForTesting(): void {
  cleanup()
  workerPathPromise = null
}
