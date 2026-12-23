import { MemoryMenu } from '../../components/memory/MemoryMenu.js'
import type { LocalJSXCommandCall } from '../../types/command.js'
import { clearMemoryFileCaches, getMemoryFiles } from '../../utils/claudemd.js'

export const call: LocalJSXCommandCall = async (onDone, context) => {
  // Clear + prime before rendering — Suspense handles the unprimed case,
  // but awaiting here avoids a fallback flash on initial open.
  clearMemoryFileCaches()
  await getMemoryFiles()
  return <MemoryMenu onDone={onDone} context={context} />
}
