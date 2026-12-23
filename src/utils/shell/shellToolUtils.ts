import { BASH_TOOL_NAME } from '../../tools/BashTool/toolName.js'
import { POWERSHELL_TOOL_NAME } from '../../tools/PowerShellTool/toolName.js'
import { isEnvTruthy } from '../envUtils.js'
import { getPlatform } from '../platform.js'
import { isWslInteropPowerShellActive } from './wslPowerShell.js'

export const SHELL_TOOL_NAMES: string[] = [BASH_TOOL_NAME, POWERSHELL_TOOL_NAME]

/**
 * Runtime gate for PowerShellTool. Windows native is opt-in via env=1
 * (external builds default off). On WSL, enable automatically when no native
 * pwsh is installed and Windows PowerShell is reachable through interop —
 * there the tool runs powershell.exe against the same filesystem and the
 * permission engine's Windows-specific branches apply.
 *
 * Used by tools.ts (tool-list visibility), processBashCommand (! routing),
 * and promptShellExecution (skill frontmatter routing) so the gate is
 * consistent across all paths that invoke PowerShellTool.call().
 */
export function isPowerShellToolEnabled(): boolean {
  if (getPlatform() === 'windows') {
    return isEnvTruthy(process.env.CLAUDE_CODE_USE_POWERSHELL_TOOL)
  }
  if (getPlatform() === 'wsl') {
    // Explicit opt-out for users who don't want interop PowerShell.
    if (process.env.CLAUDE_CODE_USE_POWERSHELL_TOOL !== undefined) {
      return isEnvTruthy(process.env.CLAUDE_CODE_USE_POWERSHELL_TOOL)
    }
    return isWslInteropPowerShellActive()
  }
  return false
}
