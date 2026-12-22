import * as React from 'react'
import { useSyncExternalStore } from 'react'
import { useInterval } from 'usehooks-ts'
import { Box, Text } from '../ink.js'
import { wrapAnsi } from '../ink/wrapAnsi.js'
import {
  type GoalState,
  getGoal,
  subscribeGoalChanges,
} from '../services/goal/goalState.js'
import { formatDuration, truncateToWidth } from '../utils/format.js'
import { useTerminalSize } from '../hooks/useTerminalSize.js'
import { MessageResponse } from './MessageResponse.js'

const GOAL_LABEL = 'Goal:'
const GOAL_LABEL_WIDTH = GOAL_LABEL.length + 1 // label + trailing space
const MAX_GOAL_ROW_LINES = 3

/**
 * Detail text for the goal status row (condition plus elapsed time and turn
 * count). Kept separate from the component so formatting can be tested
 * deterministically.
 */
export function formatGoalStatusDetail(goal: GoalState, now: number): string {
  const elapsedMs = Math.max(0, now - goal.createdAt)
  const elapsed = formatDuration(elapsedMs, { hideTrailingZeros: true })
  // continuations counts the continuation currently in progress, so the
  // current turn is not shown. Only completed extra turns are counted.
  const completedTurns = Math.max(0, goal.continuations - 1)
  if (completedTurns === 0) {
    return `${goal.condition} (${elapsed})`
  }
  const turns = `${completedTurns} ${completedTurns === 1 ? 'turn' : 'turns'}`
  return `${goal.condition} (${elapsed} · ${turns})`
}

/**
 * Plain-text form of the full row, with the label included.
 */
export function formatGoalStatusLine(goal: GoalState, now: number): string {
  return `${GOAL_LABEL} ${formatGoalStatusDetail(goal, now)}`
}

/**
 * Wraps the goal detail into at most `maxLines` lines of `width` columns.
 * Overflow past the cap is elided at the end of the last line with `…`.
 */
export function wrapGoalStatusDetail(
  goal: GoalState,
  now: number,
  width: number,
  maxLines: number = MAX_GOAL_ROW_LINES,
): string[] {
  const detail = formatGoalStatusDetail(goal, now)
  const safeWidth = Math.max(10, width)
  const wrapped = wrapAnsi(detail, safeWidth, {
    hard: true,
    trim: false,
    wordWrap: true,
  })
    .split('\n')
    .map(line => line.replace(/\s+$/, ''))
    .filter(line => line.length > 0)

  if (wrapped.length <= maxLines) {
    return wrapped.length > 0 ? wrapped : ['']
  }

  const kept = wrapped.slice(0, maxLines)
  const overflow = wrapped.slice(maxLines).join(' ')
  kept[maxLines - 1] = truncateToWidth(`${kept[maxLines - 1]} ${overflow}`, safeWidth)
  return kept
}

/**
 * Goal status shown above the task list (and under the spinner while
 * running). Long conditions wrap across lines and are elided past three
 * lines. Renders nothing when no goal is active.
 */
export function GoalStatusRow(): React.ReactNode {
  const goal = useSyncExternalStore(subscribeGoalChanges, () => getGoal())
  const [, setTick] = React.useState(0)
  useInterval(
    () => setTick(t => t + 1),
    goal?.status === 'active' ? 1000 : null,
  )
  const { columns } = useTerminalSize()

  if (!goal || goal.status !== 'active') {
    return null
  }

  // Two-column ⎿ gutter + padding consumes ~7 columns; leave room for the
  // label and its trailing space.
  const detailWidth = Math.max(10, columns - 7 - GOAL_LABEL_WIDTH)
  const lines = wrapGoalStatusDetail(goal, Date.now(), detailWidth)

  return (
    <MessageResponse>
      <Box flexDirection="column">
        {lines.map((line, index) => (
          <Text key={index} wrap="truncate-end">
            {index === 0 ? (
              <>
                <Text color="claude" bold>
                  {GOAL_LABEL}
                </Text>
                <Text dimColor> </Text>
              </>
            ) : (
              <Text dimColor>{' '.repeat(GOAL_LABEL_WIDTH)}</Text>
            )}
            <Text dimColor>{line}</Text>
          </Text>
        ))}
      </Box>
    </MessageResponse>
  )
}
