import * as React from 'react'
import type { CommandResultDisplay } from '../../commands.js'
import { Box, Text } from '../../ink.js'
import { startManualMemoryConsolidation } from '../../services/memoryConsolidation/consolidation.js'
import type { ToolUseContext } from '../../Tool.js'
import { logError } from '../../utils/log.js'
import { Dialog } from '../design-system/Dialog.js'
import { DialogHints } from '../design-system/DialogHints.js'
import { MemoryFileSelector } from './MemoryFileSelector.js'
import { getRelativeMemoryPath } from './MemoryUpdateNotification.js'
import { openMemoryFileInEditor } from './openMemoryFile.js'

type Props = {
  context: ToolUseContext
  onDone: (result?: string, options?: { display?: CommandResultDisplay }) => void
  onAutoMemoryToggle?: (enabled: boolean) => void
  /** When false, render inline for mounting inside another dialog (e.g. /config). */
  standalone?: boolean
}

function editorHint(): string {
  let editorSource = 'default'
  let editorValue = ''
  if (process.env.VISUAL) {
    editorSource = '$VISUAL'
    editorValue = process.env.VISUAL
  } else if (process.env.EDITOR) {
    editorSource = '$EDITOR'
    editorValue = process.env.EDITOR
  }
  const editorInfo =
    editorSource !== 'default'
      ? `Using ${editorSource}="${editorValue}".`
      : ''
  return editorInfo
    ? `> ${editorInfo} To change editor, set $EDITOR or $VISUAL environment variable.`
    : `> To use a different editor, set the $EDITOR or $VISUAL environment variable.`
}

export function MemoryMenu({
  context,
  onDone,
  onAutoMemoryToggle,
  standalone = true,
}: Props): React.ReactNode {
  const handleConsolidate = async () => {
    try {
      const result = await startManualMemoryConsolidation({
        toolUseContext: context,
        appendSystemMessage: context.appendSystemMessage,
      })
      onDone(result, { display: 'system' })
    } catch (error) {
      logError(error)
      onDone(`Memory consolidation failed: ${error}`, { display: 'system' })
    }
  }

  const handleSelectMemoryFile = async (memoryPath: string) => {
    try {
      await openMemoryFileInEditor(memoryPath)
      onDone(
        `Opened memory file at ${getRelativeMemoryPath(memoryPath)}\n\n${editorHint()}`,
        { display: 'system' },
      )
    } catch (error) {
      logError(error)
      onDone(`Error opening memory file: ${error}`)
    }
  }

  const handleCancel = () => {
    onDone(
      standalone ? 'Cancelled memory editing' : undefined,
      standalone ? { display: 'system' } : undefined,
    )
  }

  const body = (
    <Box flexDirection="column">
      <React.Suspense fallback={null}>
        <MemoryFileSelector
          onSelect={handleSelectMemoryFile}
          onCancel={handleCancel}
          onConsolidate={handleConsolidate}
          onAutoMemoryToggle={onAutoMemoryToggle}
          skipExitHandling={!standalone}
        />
      </React.Suspense>
    </Box>
  )

  if (!standalone) {
    return (
      <Box flexDirection="column" gap={1}>
        <Text bold color="remember">
          Memory
        </Text>
        {body}
        <DialogHints
          hints={[
            { shortcut: '↑/↓', action: 'navigate', kind: 'navigate' },
            { shortcut: 'Enter', action: 'select', kind: 'action' },
            {
              shortcut: 'Esc',
              action: 'close',
              kind: 'close',
              onClick: handleCancel,
            },
          ]}
        />
      </Box>
    )
  }

  return (
    <Dialog title="Memory" onCancel={handleCancel} color="remember">
      {body}
    </Dialog>
  )
}
