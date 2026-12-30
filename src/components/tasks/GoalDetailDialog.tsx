import React, { useState } from 'react'
import { useInterval } from 'usehooks-ts'
import type { CommandResultDisplay } from '../../commands.js'
import type { KeyboardEvent } from '../../ink/events/keyboard-event.js'
import { Box, Text } from '../../ink.js'
import { useKeybindings } from '../../keybindings/useKeybinding.js'
import {
  type GoalState,
  goalKindLabel,
} from '../../services/goal/goalState.js'
import { formatDuration } from '../../utils/format.js'
import { Dialog } from '../design-system/Dialog.js'
import { closeHint, backHint } from '../design-system/DialogHints.js'

type Props = {
  goal: GoalState
  onDone: (
    result?: string,
    options?: { display?: CommandResultDisplay; nextInput?: string },
  ) => void
  onBack?: () => void
  onPause?: () => void
  onClear?: () => void
  onResume?: () => void
  onEditGoal?: (condition: string) => void
}

export function GoalDetailDialog({
  goal,
  onDone,
  onBack,
  onPause,
  onClear,
  onResume,
  onEditGoal,
}: Props): React.ReactNode {
  const noun = goalKindLabel(goal)
  const title = noun === 'plan' ? 'Plan details' : 'Goal details'
  const [, setTick] = useState(0)
  useInterval(() => setTick(t => t + 1), goal.status === 'active' ? 1000 : null)

  const handleClose = () => onDone(`${title} dismissed`, { display: 'system' })

  useKeybindings(
    {
      'confirm:yes': handleClose,
    },
    { context: 'Confirmation' },
  )

  const handleKeyDown = (e: KeyboardEvent) => {
    if (e.key === ' ') {
      e.preventDefault()
      handleClose()
    } else if (e.key === 'p' && onPause) {
      e.preventDefault()
      onPause()
    } else if (e.key === 'x' && onClear) {
      e.preventDefault()
      onClear()
    } else if (e.key === 'r' && onResume) {
      e.preventDefault()
      onResume()
    } else if (e.key === 'e' && onEditGoal) {
      e.preventDefault()
      onEditGoal(goal.condition)
    }
  }

  const runtimeMs = Math.max(0, Date.now() - goal.createdAt)

  return (
    <Box
      flexDirection="column"
      tabIndex={0}
      autoFocus
      onKeyDown={handleKeyDown}
    >
      <Dialog
        title={title}
        onCancel={handleClose}
        {...(onBack ? { onBack } : {})}
        color="background"
        hints={[
          onBack && backHint({ onClick: onBack }),
          onResume && {
            shortcut: 'r',
            action: 'resume',
            kind: 'action',
            onClick: onResume,
          },
          onPause && {
            shortcut: 'p',
            action: 'pause',
            kind: 'action',
            onClick: onPause,
          },
          onEditGoal && {
            shortcut: 'e',
            action: `edit ${noun}`,
            kind: 'action',
            onClick: () => onEditGoal(goal.condition),
          },
          onClear && {
            shortcut: 'x',
            action: 'clear',
            kind: 'action',
            onClick: onClear,
          },
          closeHint({ onClick: handleClose }),
        ]}
      >
        <Box flexDirection="column">
          <Text>
            <Text bold>Status:</Text>{' '}
            <Text color={goal.status === 'active' ? 'suggestion' : 'warning'}>
              {goal.status === 'active' ? 'active' : goal.status}
            </Text>
          </Text>
          {noun === 'plan' && goal.title ? (
            <Text>
              <Text bold>Title:</Text> {goal.title}
            </Text>
          ) : null}
          <Text>
            <Text bold>Condition:</Text> {goal.condition}
          </Text>
          <Text>
            <Text bold>Runtime:</Text> {formatDuration(runtimeMs)}
          </Text>
          <Text>
            <Text bold>Checks:</Text> {goal.checks}/{goal.maxChecks}
          </Text>
          <Text>
            <Text bold>Last check:</Text>{' '}
            {goal.lastReason ?? 'not yet evaluated'}
          </Text>
          {goal.reason ? (
            <Text>
              <Text bold>Note:</Text> {goal.reason}
            </Text>
          ) : null}
        </Box>
      </Dialog>
    </Box>
  )
}
