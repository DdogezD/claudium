import * as React from 'react'
import { useSyncExternalStore } from 'react'
import { useInterval } from 'usehooks-ts'
import { Box, Text } from '../ink.js'
import { wrapAnsi } from '../ink/wrapAnsi.js'
import {
  type GoalState,
  getGoal,
  getGoalDisplayText,
  goalKindLabel,
  subscribeGoalChanges,
} from '../services/goal/goalState.js'
import { formatDuration, truncateToWidth } from '../utils/format.js'
import { useTerminalSize } from '../hooks/useTerminalSize.js'
import { MessageResponse } from './MessageResponse.js'

const GOAL_LABEL_WIDTH = 'Goal:'.length + 1 // label + trailing space
const MAX_GOAL_ROW_LINES = 3

/** Label shown before the status detail: "Goal:" or "Plan:". */
export function formatGoalStatusLabel(goal: GoalState): string {
  return goalKindLabel(goal) === 'plan' ? 'Plan:' : 'Goal:'
}

/**
 * Detail text for the goal status row (condition plus elapsed time). Kept
 * separate from the component so formatting can be tested deterministically.
 */
export function formatGoalStatusDetail(goal: GoalState, now: number): string {
  const elapsedMs = Math.max(0, now - goal.createdAt)
  return `${getGoalDisplayText(goal)} (${formatDuration(elapsedMs, { hideTrailingZeros: true })})`
}

/**
 * Plain-text form of the full row, with the label included.
 */
export function formatGoalStatusLine(goal: GoalState, now: number): string {
  return `${formatGoalStatusLabel(goal)} ${formatGoalStatusDetail(goal, now)}`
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
 * Goal status row content without its own MessageResponse gutter. Used as the
 * first item inside the todo list (or wrapped by GoalStatusRow when no tasks
 * are shown). Long conditions wrap across lines and are elided past three
 * lines.
 */
export function GoalStatusItem({
  goal,
}: {
  goal: GoalState
}): React.ReactNode {
  // Keep `now` as state (not just a discarded tick) so the value is part of
  // the render's cache key — otherwise memoized JSX keeps a stale elapsed time.
  const [now, setNow] = React.useState(() => Date.now())
  useInterval(
    () => setNow(Date.now()),
    goal.status === 'active' ? 1000 : null,
  )
  const { columns } = useTerminalSize()

  if (goal.status !== 'active') {
    return null
  }

  // Two-column ⎿ gutter + padding consumes ~7 columns; leave room for the
  // label and its trailing space.
  const detailWidth = Math.max(10, columns - 7 - GOAL_LABEL_WIDTH)
  const lines = wrapGoalStatusDetail(goal, now, detailWidth)

  return (
    <Box flexDirection="column">
      {lines.map((line, index) => (
        <Text key={index} wrap="truncate-end">
          {index === 0 ? (
            <>
              <Text color="claude" bold>
                {formatGoalStatusLabel(goal)}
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
  )
}

/**
 * Active goal for the current session, or undefined when there is none (or it
 * is paused/completed). Subscribes to goal changes so parents can feed
 * TaskListV2's `goal` prop without duplicating subscriptions or timers.
 */
export function useActiveGoalState(): GoalState | undefined {
  const goal = useSyncExternalStore(subscribeGoalChanges, () => getGoal())
  return goal?.status === 'active' ? goal : undefined
}

/**
 * Goal status shown above the task list (and under the spinner while
 * running), wrapped in its own MessageResponse. Renders nothing when no goal
 * is active.
 */
export function GoalStatusRow(): React.ReactNode {
  const goal = useActiveGoalState()
  if (!goal) {
    return null
  }
  return (
    <MessageResponse>
      <GoalStatusItem goal={goal} />
    </MessageResponse>
  )
}
