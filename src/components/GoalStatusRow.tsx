import * as React from 'react'
import { useSyncExternalStore } from 'react'
import { useInterval } from 'usehooks-ts'
import { Box, Text } from '../ink.js'
import { stringWidth } from '../ink/stringWidth.js'
import { wrapAnsi } from '../ink/wrapAnsi.js'
import {
  type GoalState,
  getGoal,
  getGoalDisplayText,
  goalKindLabel,
  subscribeGoalChanges,
} from '../services/goal/goalState.js'
import { formatDuration } from '../utils/format.js'
import { getGraphemeSegmenter } from '../utils/intl.js'
import { useTerminalSize } from '../hooks/useTerminalSize.js'
import { MessageResponse } from './MessageResponse.js'

const GOAL_LABEL_WIDTH = 'Goal:'.length + 1 // label + trailing space
const MAX_GOAL_ROW_LINES = 3

/** Label shown before the status detail: "Goal:" or "Plan:". */
export function formatGoalStatusLabel(goal: GoalState): string {
  return goalKindLabel(goal) === 'plan' ? 'Plan:' : 'Goal:'
}

export type GoalStatusSegment = {
  text: string
  dim: boolean
}

export type GoalStatusDetailLine = GoalStatusSegment[]

function goalStatusTitleAndTime(
  goal: GoalState,
  now: number,
): { title: string; time: string } {
  const elapsedMs = Math.max(0, now - goal.createdAt)
  return {
    title: getGoalDisplayText(goal),
    time: ` (${formatDuration(elapsedMs, { hideTrailingZeros: true })})`,
  }
}

/**
 * Detail text for the goal status row (condition plus elapsed time). Kept
 * separate from the component so formatting can be tested deterministically.
 */
export function formatGoalStatusDetail(goal: GoalState, now: number): string {
  const { title, time } = goalStatusTitleAndTime(goal, now)
  return `${title}${time}`
}

/**
 * Plain-text form of the full row, with the label included.
 */
export function formatGoalStatusLine(goal: GoalState, now: number): string {
  return `${formatGoalStatusLabel(goal)} ${formatGoalStatusDetail(goal, now)}`
}

function mergeSegments(segments: GoalStatusDetailLine): GoalStatusDetailLine {
  const merged: GoalStatusDetailLine = []
  for (const segment of segments) {
    if (!segment.text) continue
    const last = merged[merged.length - 1]
    if (last && last.dim === segment.dim) {
      last.text += segment.text
    } else {
      merged.push({ ...segment })
    }
  }
  return merged
}

function truncateSegments(
  segments: GoalStatusDetailLine,
  maxWidth: number,
): GoalStatusDetailLine {
  const plain = segments.map(segment => segment.text).join('')
  if (stringWidth(plain) <= maxWidth) return segments
  if (maxWidth <= 1) return [{ text: '…', dim: segments[0]?.dim ?? false }]

  const result: GoalStatusDetailLine = []
  let width = 0
  let truncated = false
  for (const segment of segments) {
    for (const { segment: grapheme } of getGraphemeSegmenter().segment(
      segment.text,
    )) {
      const graphemeWidth = stringWidth(grapheme)
      if (width + graphemeWidth > maxWidth - 1) {
        truncated = true
        break
      }
      const last = result[result.length - 1]
      if (last && last.dim === segment.dim) {
        last.text += grapheme
      } else {
        result.push({ text: grapheme, dim: segment.dim })
      }
      width += graphemeWidth
    }
    if (truncated) break
  }
  const last = result[result.length - 1]
  if (last) {
    last.text += '…'
  } else {
    result.push({ text: '…', dim: segments[0]?.dim ?? false })
  }
  return result
}

function segmentsForWrappedLine(
  line: string,
  detailChars: string[],
  timeStart: number,
  cursor: { index: number },
): GoalStatusDetailLine {
  const segments: GoalStatusDetailLine = []
  for (const char of line) {
    let index = detailChars.indexOf(char, cursor.index)
    if (index !== -1) {
      cursor.index = index + 1
    } else {
      index = cursor.index
    }
    const dim = index >= timeStart
    const last = segments[segments.length - 1]
    if (last && last.dim === dim) {
      last.text += char
    } else {
      segments.push({ text: char, dim })
    }
  }
  return segments
}

/**
 * Wraps the goal detail into at most `maxLines` styled lines of `width`
 * columns: the title renders normally while the trailing elapsed time stays
 * dim. Overflow past the cap is elided at the end of the last line with `…`.
 */
export function wrapGoalStatusDetailLines(
  goal: GoalState,
  now: number,
  width: number,
  maxLines: number = MAX_GOAL_ROW_LINES,
): GoalStatusDetailLine[] {
  const { title, time } = goalStatusTitleAndTime(goal, now)
  const detail = `${title}${time}`
  const safeWidth = Math.max(10, width)
  const rawLines = wrapAnsi(detail, safeWidth, {
    hard: true,
    trim: false,
    wordWrap: true,
  })
    .split('\n')
    .map(line => line.replace(/\s+$/, ''))
    .filter(line => line.length > 0)

  if (rawLines.length === 0) {
    return [[{ text: '', dim: false }]]
  }

  const detailChars = Array.from(detail)
  const timeStart = Array.from(title).length
  const cursor = { index: 0 }
  const lines = rawLines.map(line =>
    segmentsForWrappedLine(line, detailChars, timeStart, cursor),
  )

  if (lines.length <= maxLines) {
    return lines
  }

  const kept = lines.slice(0, maxLines)
  const overflow = lines.slice(maxLines)
  const combined: GoalStatusDetailLine = [...kept[maxLines - 1]!]
  combined.push({ text: ' ', dim: false })
  overflow.forEach((line, index) => {
    if (index > 0) combined.push({ text: ' ', dim: false })
    combined.push(...line)
  })
  kept[maxLines - 1] = truncateSegments(mergeSegments(combined), safeWidth)
  return kept
}

/**
 * Plain-text wrapper for the styled detail lines.
 */
export function wrapGoalStatusDetail(
  goal: GoalState,
  now: number,
  width: number,
  maxLines: number = MAX_GOAL_ROW_LINES,
): string[] {
  return wrapGoalStatusDetailLines(goal, now, width, maxLines).map(line =>
    line.map(segment => segment.text).join(''),
  )
}

/**
 * Goal status row without its own MessageResponse gutter. The todo branch
 * can follow it inside the same response. Long conditions wrap across lines
 * and are elided past three lines.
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
  const lines = wrapGoalStatusDetailLines(goal, now, detailWidth)

  return (
    <Box flexDirection="column">
      {lines.map((line, index) => (
        <Text key={index} wrap="truncate-end">
          {index === 0 ? (
            <>
              <Text color="claude" bold>
                {formatGoalStatusLabel(goal)}
              </Text>
              <Text> </Text>
            </>
          ) : (
            <Text>{' '.repeat(GOAL_LABEL_WIDTH)}</Text>
          )}
          {line.map((segment, segmentIndex) => (
            <Text key={segmentIndex} dimColor={segment.dim}>
              {segment.text}
            </Text>
          ))}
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
