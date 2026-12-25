/**
 * WSL interop helpers for invoking Windows PowerShell from inside WSL.
 *
 * When Claude runs in WSL, Windows executables on the PATH (powershell.exe)
 * can be spawned directly. Windows PowerShell sees the Linux filesystem as
 * UNC paths (`\\wsl.localhost\<distro>\...`), so Unix absolute paths do not
 * resolve unless a drive mapping exists. The provider creates a PSDrive
 * pointing at the WSL root and mirrors a Linux cwd to it, which makes
 * `/home/user/proj` work as a PowerShell path and keeps the cwd tracking
 * file writable by the Windows process.
 *
 * This module owns the conventions so the provider, parser and hook paths
 * agree on them.
 */

import { getPlatform } from '../platform.js'
import { whichSync } from '../which.js'

/** Name of the drive the interop prologue maps to the WSL root. */
export const WSL_POWERSHELL_DRIVE = 'CLAUDIUM_WSL'

/** True when the current platform is WSL and PowerShell interop is usable. */
export function isWslPlatform(): boolean {
  return getPlatform() === 'wsl'
}

/** WSL distro name from the environment (empty string when unavailable). */
export function getWslDistroName(): string {
  return process.env.WSL_DISTRO_NAME ?? ''
}

/**
 * Whether `shellPath` is a Windows executable invoked through WSL interop
 * (i.e. a `.exe` path under `/mnt/c/...` on WSL).
 */
export function isWslInteropPowerShell(shellPath: string): boolean {
  return isWslPlatform() && /\.exe$/i.test(shellPath)
}

/**
 * Root of the current WSL distro as a Windows UNC path
 * (`\\wsl.localhost\<distro>`), or undefined when the distro name is unknown.
 */
export function getWslRootUnc(): string | undefined {
  const distro = getWslDistroName()
  if (!distro) return undefined
  return `\\\\wsl.localhost\\${distro}`
}

/** Convert a Linux absolute path to the drive-mapped PowerShell path. */
export function linuxPathToPsDrivePath(linuxPath: string): string {
  const normalized = linuxPath.replace(/\\/g, '/')
  const withSlash = normalized.startsWith('/') ? normalized : `/${normalized}`
  const drive = /^\/mnt\/([a-z])(?:\/|$)/.exec(withSlash)?.[1]
  if (drive) {
    return `${drive.toUpperCase()}:\\${withSlash.slice(7).replace(/\//g, '\\')}`
  }
  return `${WSL_POWERSHELL_DRIVE}:${withSlash.replace(/\//g, '\\')}`
}

/**
 * Map a path that starts with the interop PSDrive (`CLAUDIUM_WSL:\...`) back
 * to the Linux path it points at, so permission validation resolves it
 * against the real filesystem. Returns the input unchanged for other paths.
 */
export function mapWslPsDrivePathToLinux(path: string): string {
  const normalized = path.replace(/\\/g, '/')
  const prefix = `${WSL_POWERSHELL_DRIVE.toLowerCase()}:`
  if (!normalized.toLowerCase().startsWith(prefix)) return path
  const rest = normalized.slice(prefix.length)
  return rest.startsWith('/') ? rest : `/${rest}`
}

/**
 * PowerShell prologue for WSL interop: maps the WSL root to a drive and sets
 * the cwd to the Linux path via that drive, so the Linux path is the working
 * directory the user expects.
 */
export function buildWslInteropPrologue(linuxCwd: string): string {
  const root = getWslRootUnc()
  if (!root) return ''
  const drive = WSL_POWERSHELL_DRIVE
  const psCwd = linuxPathToPsDrivePath(linuxCwd).replace(/'/g, "''")
  return [
    `if (-not (Get-PSDrive -Name ${drive} -ErrorAction SilentlyContinue)) { New-PSDrive -Name ${drive} -PSProvider FileSystem -Root '${root.replace(/'/g, "''")}' -Scope Global -ErrorAction Stop | Out-Null };`,
    `Set-Location -LiteralPath '${psCwd}' -ErrorAction Stop;`,
  ].join(' ')
}

/**
 * PowerShell epilogue snippet that writes the Linux-form cwd to the tracking
 * file. Used in place of the plain `(Get-Location).Path` write on interop,
 * where ProviderPath is a UNC path and must be converted back to /home/...
 */
export function buildWslInteropCwdWrite(
  escapedCwdFilePath: string,
  wslRootUnc: string,
): string {
  const unc = wslRootUnc.replace(/'/g, "''")
  return [
    `$__p = (Get-Location).ProviderPath;`,
    `if ($__p.StartsWith('${unc}', [System.StringComparison]::OrdinalIgnoreCase)) { $__p = '/' + $__p.Substring(${wslRootUnc.length}).TrimStart('\\').Replace('\\','/') };`,
    `if ($__p -match '^([A-Za-z]):\\\\(.*)$') { $__p = '/mnt/' + $Matches[1].ToLowerInvariant() + '/' + $Matches[2].Replace('\\','/') };`,
    `$__p | Out-File -LiteralPath '${escapedCwdFilePath}' -Encoding utf8 -NoNewline;`,
  ].join(' ')
}

/**
 * Explicit PowerShell executable override (CLAUDE_CODE_POWERSHELL_PATH).
 * undefined = not set (auto-detect), null = forced unavailable (empty value),
 * string = use this executable.
 */
export function getPowerShellPathOverride(): string | null | undefined {
  const raw = process.env.CLAUDE_CODE_POWERSHELL_PATH
  if (raw === undefined) return undefined
  const trimmed = raw.trim()
  return trimmed === '' ? null : trimmed
}

/**
 * Whether a native (Linux/macOS) PowerShell binary is on PATH. Matches the
 * preference order in findPowerShell(): native pwsh/powershell wins over WSL
 * interop executables.
 */
function hasNativePowerShell(): boolean {
  return whichSync('pwsh') !== null || whichSync('powershell') !== null
}

let cachedInteropActive: boolean | null = null

/**
 * True when the selected PowerShell would be a Windows executable invoked
 * through WSL interop: running on WSL, no native pwsh/powershell shadows it,
 * an .exe is reachable on PATH, and the distro name is known so the drive
 * mapping can be built.
 *
 * Cached because whichSync spawns on the node fallback and this is consulted
 * from sync permission/path validation on every command.
 */
export function isWslInteropPowerShellActive(): boolean {
  if (cachedInteropActive !== null) return cachedInteropActive
  let active = false
  if (isWslPlatform() && getWslRootUnc()) {
    const override = getPowerShellPathOverride()
    if (override === null) {
      active = false
    } else if (override !== undefined) {
      active = isWslInteropPowerShell(override)
    } else if (!hasNativePowerShell()) {
      active =
        whichSync('pwsh.exe') !== null || whichSync('powershell.exe') !== null
    }
  }
  cachedInteropActive = active
  return active
}

/** Clear the interop detection cache (tests / after PATH changes). */
export function resetWslPowerShellCache(): void {
  cachedInteropActive = null
}

/**
 * True when the shell host to talk to is Windows PowerShell semantics: native
 * Windows, or WSL interop running powershell.exe. Permission/path analysis
 * uses this to pick Windows-specific aliases and path rules.
 */
export function isWindowsPowerShellHost(): boolean {
  return getPlatform() === 'windows' || isWslInteropPowerShellActive()
}

/**
 * Prefix for a PowerShell command run over WSL interop so stdout/stderr come
 * back as UTF-8 instead of the Windows console codepage. No-op on Windows
 * native (console encoding is handled by the console host there).
 */
export function getWslInteropEncodingPrologue(shellPath: string): string {
  if (!isWslInteropPowerShell(shellPath)) return ''
  return "[Console]::OutputEncoding=[System.Text.Encoding]::UTF8; $ProgressPreference='SilentlyContinue'; "
}
