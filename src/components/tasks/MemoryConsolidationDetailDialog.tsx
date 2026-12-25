import React from 'react'
import type { DeepImmutable } from 'src/types/utils.js'
import { useElapsedTime } from '../../hooks/useElapsedTime.js'
import type { KeyboardEvent } from '../../ink/events/keyboard-event.js'
import { Box, Text } from '../../ink.js'
import { useKeybindings } from '../../keybindings/useKeybinding.js'
import type { MemoryConsolidationTaskState } from '../../tasks/MemoryConsolidationTask/MemoryConsolidationTask.js'
import { plural } from '../../utils/stringUtils.js'
import { Byline } from '../design-system/Byline.js'
import { Dialog } from '../design-system/Dialog.js'
import { KeyboardShortcutHint } from '../design-system/KeyboardShortcutHint.js'

type Props = {
  task: DeepImmutable<MemoryConsolidationTaskState>
  onDone: () => void
  onBack?: () => void
  onKill?: () => void
}

export function MemoryConsolidationDetailDialog({
  task,
  onDone,
  onBack,
  onKill,
}: Props): React.ReactNode {
  const elapsedTime = useElapsedTime(
    task.startTime,
    task.status === 'running',
    1000,
    0,
  )

  // Dialog handles confirm:no (Esc) → onCancel. Wire confirm:yes (Enter/y) too.
  useKeybindings({ 'confirm:yes': onDone }, { context: 'Confirmation' })

  const handleKeyDown = (e: KeyboardEvent) => {
    if (e.key === ' ') {
      e.preventDefault()
      onDone()
    } else if (e.key === 'left' && onBack) {
      e.preventDefault()
      onBack()
    } else if (e.key === 'x' && task.status === 'running' && onKill) {
      e.preventDefault()
      onKill()
    }
  }

  return (
    <Box
      flexDirection="column"
      tabIndex={0}
      autoFocus
      onKeyDown={handleKeyDown}
    >
      <Dialog
        title="Memory consolidation"
        subtitle={
          <Text dimColor>
            {elapsedTime} · reviewing {task.sessionsReviewing}{' '}
            {plural(task.sessionsReviewing, 'session')}
            {task.filesTouched.length > 0 && (
              <>
                {' '}
                · {task.filesTouched.length}{' '}
                {plural(task.filesTouched.length, 'file')} touched
              </>
            )}
          </Text>
        }
        onCancel={onDone}
        color="background"
        inputGuide={exitState =>
          exitState.pending ? (
            <Text>Press {exitState.keyName} again to exit</Text>
          ) : (
            <Byline>
              {onBack && (
                <KeyboardShortcutHint
                  shortcut="←"
                  action="go back"
                  onClick={onBack}
                />
              )}
              <KeyboardShortcutHint
                shortcut="Esc/Enter/Space"
                action="close"
                onClick={onDone}
              />
              {task.status === 'running' && onKill && (
                <KeyboardShortcutHint
                  shortcut="x"
                  action="stop"
                  onClick={onKill}
                />
              )}
            </Byline>
          )
        }
      >
        <Box flexDirection="column" gap={1}>
          <Text>
            <Text bold>Status:</Text>{' '}
            {task.status === 'running' ? (
              <Text color="background">running</Text>
            ) : task.status === 'completed' ? (
              <Text color="success">{task.status}</Text>
            ) : (
              <Text color="error">{task.status}</Text>
            )}
          </Text>
        </Box>
      </Dialog>
    </Box>
  )
}
