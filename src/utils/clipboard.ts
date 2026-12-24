import { execFileNoThrowWithCwd } from './execFileNoThrow.js'
import { getPlatform } from './platform.js'
import { which } from './which.js'

const CLIPBOARD_TIMEOUT_MS = 2000

// PowerShell 5.1 writes stdout in the console code page (often GBK/CP1252 on
// Windows). Force UTF-8 so non-ASCII clipboard text survives the pipe back to
// Node. Get-Clipboard -Raw can return $null on an empty clipboard, and
// Console.Out.Write rejects null, so guard before writing.
const POWERSHELL_READ_SCRIPT =
  '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; ' +
  '$t = Get-Clipboard -Raw; ' +
  'if ($null -ne $t) { [Console]::Out.Write($t) }'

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
    const result = await execFileNoThrowWithCwd(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', POWERSHELL_READ_SCRIPT],
      { timeout: CLIPBOARD_TIMEOUT_MS },
    )
    if (result.code !== 0 || result.stdout.length === 0) return null
    return result.stdout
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
