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
      `Set-Location '${WSL_POWERSHELL_DRIVE}:\\home\\user\\proj'`,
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
      `Out-File -FilePath '${WSL_POWERSHELL_DRIVE}:\\tmp\\cwd-file'`,
    )
  })

  test('explicit path override wins, empty value forces unavailable', () => {
    delete process.env.CLAUDE_CODE_POWERSHELL_PATH
    expect(getPowerShellPathOverride()).toBeUndefined()
    process.env.CLAUDE_CODE_POWERSHELL_PATH = ''
    expect(getPowerShellPathOverride()).toBeNull()
    process.env.CLAUDE_CODE_POWERSHELL_PATH = '/custom/pwsh'
    expect(getPowerShellPathOverride()).toBe('/custom/pwsh')
  })
})
