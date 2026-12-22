import { resolve } from 'path'
import { setOriginalCwd } from '../../bootstrap/state.js'
import type { LocalJSXCommandContext } from '../../commands.js'
import { clearSystemPromptSections } from '../../constants/systemPromptSections.js'
import type { ToolUseContext } from '../../Tool.js'
import type { LocalJSXCommandOnDone } from '../../types/command.js'
import { clearMemoryFileCaches } from '../../utils/claudemd.js'
import { getCwd } from '../../utils/cwd.js'
import { errorMessage, getErrnoCode } from '../../utils/errors.js'
import { getFsImplementation } from '../../utils/fsOperations.js'
import { expandPath } from '../../utils/path.js'
import { getPlansDirectory } from '../../utils/plans.js'
import { setCwd } from '../../utils/Shell.js'

export type ChangeDirectoryResult =
  | { ok: true; cwd: string }
  | { ok: false; error: string }

/**
 * Resolve a target path relative to the current session cwd, expanding `~`.
 * Returns the absolute path even if it does not exist yet.
 */
export function resolveCdTarget(targetPath: string, cwd = getCwd()): string {
  return resolve(expandPath(targetPath.trim(), cwd))
}

/**
 * Switch the session to a new working directory without touching
 * conversation history (keeps the prompt cache intact).
 * Validates the target first so failures leave all state untouched.
 */
export function changeSessionWorkingDirectory(
  targetPath: string,
): ChangeDirectoryResult {
  const trimmed = targetPath.trim()
  if (!trimmed) {
    return { ok: false, error: 'Please provide a directory path. Usage: /cd <path>' }
  }

  const absolutePath = resolveCdTarget(trimmed, getCwd())

  // Validate existence and type before mutating any state.
  let isDirectory: boolean
  try {
    isDirectory = getFsImplementation().statSync(absolutePath).isDirectory()
  } catch (e) {
    const code = getErrnoCode(e)
    if (code === 'ENOENT' || code === 'ENOTDIR') {
      return { ok: false, error: `Path "${absolutePath}" does not exist.` }
    }
    if (code === 'EACCES' || code === 'EPERM') {
      return {
        ok: false,
        error: `Cannot access "${absolutePath}": permission denied.`,
      }
    }
    return {
      ok: false,
      error: `Cannot switch to "${absolutePath}": ${errorMessage(e)}`,
    }
  }

  if (!isDirectory) {
    return { ok: false, error: `"${absolutePath}" is not a directory.` }
  }

  // process.chdir first so a failure (e.g. race deleting the dir) does not
  // leave the in-memory cwd changed. setCwd then realpaths the directory.
  try {
    process.chdir(absolutePath)
  } catch (e) {
    return {
      ok: false,
      error: `Cannot switch to "${absolutePath}": ${errorMessage(e)}`,
    }
  }
  setCwd(absolutePath)
  setOriginalCwd(getCwd())

  // Invalidate caches derived from the previous cwd, mirroring the cleanup
  // EnterWorktreeTool / ExitWorktreeTool perform on a mid-session switch.
  clearSystemPromptSections()
  clearMemoryFileCaches()
  getPlansDirectory.cache.clear?.()

  return { ok: true, cwd: getCwd() }
}

export async function call(
  onDone: LocalJSXCommandOnDone,
  _context: ToolUseContext & LocalJSXCommandContext,
  args: string,
): Promise<null> {
  const target = (args ?? '').trim()
  if (!target) {
    onDone(
      `Current working directory: ${getCwd()}\nUsage: /cd <path>`,
      { display: 'system' },
    )
    return null
  }

  const result = changeSessionWorkingDirectory(target)
  if (result.ok === false) {
    onDone(result.error, { display: 'system' })
    return null
  }

  onDone(`Session moved to ${result.cwd}`, { display: 'system' })
  return null
}
