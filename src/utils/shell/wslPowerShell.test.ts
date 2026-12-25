import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import {
  WSL_POWERSHELL_DRIVE,
  buildWslInteropCwdWrite,
  buildWslInteropPrologue,
  getPowerShellPathOverride,
  isWslInteropPowerShell,
  linuxPathToPsDrivePath,
  mapWslPsDrivePathToLinux,
  resetWslPowerShellCache,
} from './wslPowerShell.js'
import { getPlatform } from '../platform.js'

const ORIGINAL_DISTRO = process.env.WSL_DISTRO_NAME
const ORIGINAL_OVERRIDE = process.env.CLAUDE_CODE_POWERSHELL_PATH

beforeEach(() => {
  resetWslPowerShellCache()
})

afterEach(() => {
  if (ORIGINAL_DISTRO === undefined) delete process.env.WSL_DISTRO_NAME
  else process.env.WSL_DISTRO_NAME = ORIGINAL_DISTRO
  if (ORIGINAL_OVERRIDE === undefined) {
    delete process.env.CLAUDE_CODE_POWERSHELL_PATH
  } else {
    process.env.CLAUDE_CODE_POWERSHELL_PATH = ORIGINAL_OVERRIDE
  }
  resetWslPowerShellCache()
})

describe('WSL interop PowerShell helpers', () => {
  test('maps Linux absolute paths to the interop PSDrive and back', () => {
    const drivePath = linuxPathToPsDrivePath('/home/user/proj')
    expect(drivePath).toBe(`${WSL_POWERSHELL_DRIVE}:\\home\\user\\proj`)
    expect(mapWslPsDrivePathToLinux(drivePath)).toBe('/home/user/proj')
  })

  test('leaves non-drive paths untouched when mapping back', () => {
    expect(mapWslPsDrivePathToLinux('C:\\Users\\x')).toBe('C:\\Users\\x')
    expect(mapWslPsDrivePathToLinux('./relative.txt')).toBe('./relative.txt')
    expect(mapWslPsDrivePathToLinux('/abs/path')).toBe('/abs/path')
  })

  test('detects interop PowerShell by .exe suffix on WSL only', () => {
    const winExe = 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe'
    expect(isWslInteropPowerShell('/opt/microsoft/powershell/7/pwsh')).toBe(
      false,
    )
    expect(isWslInteropPowerShell(winExe)).toBe(getPlatform() === 'wsl')
  })

  test('prologue maps the WSL root and cds to the drive-mapped cwd', () => {
    process.env.WSL_DISTRO_NAME = 'Ubuntu'
    const prologue = buildWslInteropPrologue('/home/user/proj')
    expect(prologue).toContain(`New-PSDrive -Name ${WSL_POWERSHELL_DRIVE}`)
    expect(prologue).toContain(`\\\\wsl.localhost\\Ubuntu`)
    expect(prologue).toContain(
      `Set-Location -LiteralPath '${WSL_POWERSHELL_DRIVE}:\\home\\user\\proj' -ErrorAction Stop`,
    )
  })

  test('uses literal native Windows paths for mounted drives', () => {
    process.env.WSL_DISTRO_NAME = 'Ubuntu'
    expect(linuxPathToPsDrivePath('/mnt/d')).toBe('D:\\')
    expect(linuxPathToPsDrivePath('/mnt/cache')).toBe(`${WSL_POWERSHELL_DRIVE}:\\mnt\\cache`)
    expect(buildWslInteropPrologue("/mnt/c/Users/O'Brien [1]")).toContain(
      `Set-Location -LiteralPath 'C:\\Users\\O''Brien [1]' -ErrorAction Stop;`,
    )
  })

  test('cwd write converts the UNC provider path back to a Linux path', () => {
    const snippet = buildWslInteropCwdWrite(
      `${WSL_POWERSHELL_DRIVE}:\\tmp\\cwd-file`,
      '\\\\wsl.localhost\\Ubuntu',
    )
    expect(snippet).toContain('(Get-Location).ProviderPath')
    expect(snippet).toContain('\\\\wsl.localhost\\Ubuntu')
    expect(snippet).toContain(
      `Out-File -LiteralPath '${WSL_POWERSHELL_DRIVE}:\\tmp\\cwd-file'`,
    )
  })

  test.skipIf(!ORIGINAL_DISTRO || !Bun.which('powershell.exe'))(
    'round-trips native cwd and stops before executing commands in a missing directory',
    () => {
      const run = (cwd: string) => {
        const file = linuxPathToPsDrivePath(`/tmp/${crypto.randomUUID()}`)
        const command =
          buildWslInteropPrologue(cwd) +
          'Write-Output EXECUTED; ' +
          buildWslInteropCwdWrite(file, `\\\\wsl.localhost\\${ORIGINAL_DISTRO}`) +
          `Get-Content -LiteralPath '${file}' -Encoding utf8; Remove-Item -LiteralPath '${file}'`
        return Bun.spawnSync([
          'powershell.exe', '-NoProfile', '-NonInteractive', '-EncodedCommand',
          Buffer.from(command, 'utf16le').toString('base64'),
        ])
      }
      const native = run('/mnt/c')
      expect(native.exitCode).toBe(0)
      expect(native.stdout.toString().trim()).toEndWith('/mnt/c/')
      const missing = run(`/mnt/c/${crypto.randomUUID()}`)
      expect(missing.exitCode).not.toBe(0)
      expect(missing.stdout.toString()).not.toContain('EXECUTED')
    },
    15000,
  )

  test('explicit path override wins, empty value forces unavailable', () => {
    delete process.env.CLAUDE_CODE_POWERSHELL_PATH
    expect(getPowerShellPathOverride()).toBeUndefined()
    process.env.CLAUDE_CODE_POWERSHELL_PATH = ''
    expect(getPowerShellPathOverride()).toBeNull()
    process.env.CLAUDE_CODE_POWERSHELL_PATH = '/custom/pwsh'
    expect(getPowerShellPathOverride()).toBe('/custom/pwsh')
  })
})
