import { mkdir, writeFile } from 'fs/promises'
import { getClaudeConfigHomeDir } from '../../utils/envUtils.js'
import { getErrnoCode } from '../../utils/errors.js'
import { editFileInEditor } from '../../utils/promptEditor.js'

/**
 * Ensure the memory file exists, then open it in the user's editor.
 */
export async function openMemoryFileInEditor(memoryPath: string): Promise<void> {
  // Create claude directory if it doesn't exist (idempotent with recursive)
  if (memoryPath.includes(getClaudeConfigHomeDir())) {
    await mkdir(getClaudeConfigHomeDir(), { recursive: true })
  }

  // Create file if it doesn't exist (wx flag fails if file exists,
  // which we catch to preserve existing content)
  try {
    await writeFile(memoryPath, '', {
      encoding: 'utf8',
      flag: 'wx',
    })
  } catch (e: unknown) {
    if (getErrnoCode(e) !== 'EEXIST') {
      throw e
    }
  }
  editFileInEditor(memoryPath)
}
