import { ContextMenu } from '../../components/ContextMenu.js'
import type { LocalJSXCommandCall } from '../../types/command.js'

export const call: LocalJSXCommandCall = async (onDone, context) => {
  return <ContextMenu onDone={onDone} context={context} />
}
