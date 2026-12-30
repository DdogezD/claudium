import figures from 'figures'
import * as React from 'react'
import { useMemo, useState } from 'react'
import { useTerminalSize } from 'src/hooks/useTerminalSize.js'
import { stringWidth } from 'src/ink/stringWidth.js'
import { useAppState, useSetAppState } from 'src/state/AppState.js'
import {
  enterTeammateView,
  exitTeammateView,
} from 'src/state/teammateViewHelpers.js'
import { getPillLabel, pillNeedsCta } from 'src/tasks/pillLabel.js'
import {
  goalKindLabel,
  type GoalState,
} from 'src/services/goal/goalState.js'
import {
  type BackgroundTaskState,
  isBackgroundTask,
  type TaskState,
} from 'src/tasks/types.js'
import { calculateHorizontalScrollWindow } from 'src/utils/horizontalScroll.js'
import { Box, Text } from '../../ink.js'
import {
  AGENT_COLOR_TO_THEME_COLOR,
  AGENT_COLORS,
  type AgentColorName,
} from '../../tools/AgentTool/agentColorManager.js'
import type { Theme } from '../../utils/theme.js'
import { KeyboardShortcutHint } from '../design-system/KeyboardShortcutHint.js'
import { shouldHideTasksFooter } from './taskStatusUtils.js'

type Props = {
  tasksSelected: boolean
  goal?: GoalState
  isViewingTeammate?: boolean
  teammateFooterIndex?: number
  isLeaderIdle?: boolean
  onOpenDialog?: (taskId?: string) => void
  /**
   * First half of the two-step mouse path (mirrors ↓ selecting the pill):
   * selects the tasks pill and points it at the given agent row. The second
   * click on the same row confirms (opens the dialog / enters the view).
   */
  onSelectAgent?: (agentIndex: number) => void
}

export function BackgroundTaskStatus({
  tasksSelected,
  goal,
  isViewingTeammate,
  teammateFooterIndex = 0,
  isLeaderIdle = false,
  onOpenDialog,
  onSelectAgent,
}: Props): React.ReactNode {
  const setAppState = useSetAppState()
  const { columns } = useTerminalSize()
  const tasks = useAppState(s => s.tasks)
  const viewingAgentTaskId = useAppState(s => s.viewingAgentTaskId)

  const runningTasks = useMemo(
    () =>
      (Object.values(tasks ?? {}) as TaskState[]).filter(
        t => isBackgroundTask(t),
      ),
    [tasks],
  )

  // Check if all tasks are in-process teammates (team mode)
  // In spinner-tree mode, don't show teammate pills (teammates appear in the spinner tree)
  const expandedView = useAppState(s => s.expandedView)
  const showSpinnerTree = expandedView === 'teammates'
  const allTeammates =
    !showSpinnerTree &&
    runningTasks.length > 0 &&
    runningTasks.every(t => t.type === 'in_process_teammate')

  // Memoize teammate-related computations at the top level (rules of hooks)
  const teammateEntries = useMemo(
    () =>
      runningTasks
        .filter(
          (t): t is BackgroundTaskState & { type: 'in_process_teammate' } =>
            t.type === 'in_process_teammate',
        )
        .sort((a, b) =>
          a.identity.agentName.localeCompare(b.identity.agentName),
        ),
    [runningTasks],
  )

  // Build array of all pills with their activity state
  // Each pill is "@{name}" and separator is " " (1 char)
  // Sort idle agents to the end, but only when not in selection mode
  // to avoid reordering while user is arrowing through the list
  // "main" always stays first regardless of idle state
  const allPills = useMemo(() => {
    const mainPill = {
      name: 'main',
      color: undefined as keyof Theme | undefined,
      isIdle: isLeaderIdle,
      taskId: undefined as string | undefined,
    }

    const teammatePills = teammateEntries.map(t => ({
      name: t.identity.agentName,
      color: getAgentThemeColor(t.identity.color),
      isIdle: t.isIdle,
      taskId: t.id,
    }))

    // Only sort teammates when not selecting to avoid reordering during navigation
    if (!tasksSelected) {
      teammatePills.sort((a, b) => {
        // Active agents first, idle agents last
        if (a.isIdle !== b.isIdle) return a.isIdle ? 1 : -1
        return 0 // Keep original order within each group
      })
    }

    // main always first, then sorted teammates
    const pills = [mainPill, ...teammatePills]

    // Add idx after sorting
    return pills.map((pill, i) => ({ ...pill, idx: i }))
  }, [teammateEntries, isLeaderIdle, tasksSelected])

  // Calculate pill widths (including separator space, except first)
  const pillWidths = useMemo(
    () =>
      allPills.map((pill, i) => {
        const pillText = `@${pill.name}`
        // First pill has no leading space, others have 1 space separator
        return stringWidth(pillText) + (i > 0 ? 1 : 0)
      }),
    [allPills],
  )

  // "running" only while the session is actually working the goal; an active
  // goal with an idle session (restored session, checker unavailable) is
  // armed, not running.
  const goalLabel =
    goal !== undefined && goal.status !== 'completed'
      ? `${goalKindLabel(goal)} ${
          goal.status === 'paused'
            ? 'paused'
            : isLeaderIdle
              ? 'idle'
              : 'running'
        }`
      : undefined

  if (allTeammates || (!showSpinnerTree && isViewingTeammate)) {
    const selectedIdx = tasksSelected ? teammateFooterIndex : -1
    // Which agent is currently foregrounded (bold)
    const viewedIdx = viewingAgentTaskId
      ? teammateEntries.findIndex(t => t.id === viewingAgentTaskId) + 1
      : 0 // 0 = main/leader

    // Calculate available width for pills
    // Reserve space for: arrows, hint, and minimal padding
    // Pills are rendered on their own line when in team mode
    const ARROW_WIDTH = 2 // arrow char + space
    const HINT_WIDTH = 20 // shift+↓ to expand
    const PADDING = 4 // minimal safety margin
    const availableWidth = Math.max(20, columns - HINT_WIDTH - PADDING)

    // Calculate visible window of pills
    const { startIndex, endIndex, showLeftArrow, showRightArrow } =
      calculateHorizontalScrollWindow(
        pillWidths,
        availableWidth,
        ARROW_WIDTH,
        selectedIdx >= 0 ? selectedIdx : 0,
      )

    const visiblePills = allPills.slice(startIndex, endIndex)

    return (
      <>
        {goalLabel && (
          <>
            <SummaryPill selected={false} onClick={onOpenDialog}>
              {goalLabel}
            </SummaryPill>
            <Text> · </Text>
          </>
        )}
        {showLeftArrow && <Text dimColor>{figures.arrowLeft} </Text>}
        {visiblePills.map((pill, i) => {
          // First visible pill has no leading separator
          // (left arrow already provides spacing if present)
          const needsSeparator = i > 0
          return (
            <React.Fragment key={pill.name}>
              {needsSeparator && <Text> </Text>}
              <AgentPill
                name={pill.name}
                color={pill.color}
                isSelected={selectedIdx === pill.idx}
                isViewed={viewedIdx === pill.idx}
                isIdle={pill.isIdle}
                onClick={() => {
                  // Two-step like the keyboard path (↓ selects, Enter
                  // confirms): the first click only selects the agent row,
                  // clicking the selected row enters/exits its view.
                  if (selectedIdx !== pill.idx) {
                    onSelectAgent?.(pill.idx)
                    return
                  }
                  if (pill.taskId) enterTeammateView(pill.taskId, setAppState)
                  else exitTeammateView(setAppState)
                }}
              />
            </React.Fragment>
          )
        })}
        {showRightArrow && <Text dimColor> {figures.arrowRight}</Text>}
        <Text dimColor> · </Text>
        <KeyboardShortcutHint
          shortcut="shift + ↓"
          action="expand"
          onClick={() =>
            setAppState(prev =>
              prev.expandedView === 'teammates' &&
              prev.viewSelectionMode === 'selecting-agent'
                ? prev
                : {
                    ...prev,
                    expandedView: 'teammates' as const,
                    viewSelectionMode: 'selecting-agent',
                    selectedIPAgentIndex: -1,
                  },
            )
          }
        />
      </>
    )
  }

  // In spinner-tree mode, don't show any footer status for teammates
  // (they appear in the spinner tree above). A goal/plan status still shows.
  if (shouldHideTasksFooter(tasks ?? {}, showSpinnerTree) && !goalLabel) {
    return null
  }

  if (runningTasks.length === 0 && !goalLabel) {
    return null
  }

  const taskLabel =
    runningTasks.length > 0
      ? `${getPillLabel(runningTasks)} running`
      : undefined
  const label = [goalLabel, taskLabel].filter(Boolean).join(', ')
  return (
    <>
      <SummaryPill
        selected={tasksSelected}
        onClick={() => {
          // Two-step like ↓ then Enter: the first click selects the pill,
          // the second opens the dialog (and clears the selection, matching
          // footer:openSelected).
          if (tasksSelected) {
            onOpenDialog?.()
            setAppState(prev => ({ ...prev, footerSelection: null }))
          } else {
            setAppState(prev =>
              prev.footerSelection === 'tasks'
                ? prev
                : { ...prev, footerSelection: 'tasks' },
            )
          }
        }}
      >
        {label}
      </SummaryPill>
      {pillNeedsCta(runningTasks) && (
        <Text dimColor> · {figures.arrowDown} to view</Text>
      )}
    </>
  )
}

type AgentPillProps = {
  name: string
  color?: keyof Theme
  isSelected: boolean
  isViewed: boolean
  isIdle: boolean
  onClick?: () => void
}

function AgentPill({
  name,
  color,
  isSelected,
  isViewed,
  isIdle,
  onClick,
}: AgentPillProps): React.ReactNode {
  const [hover, setHover] = useState(false)
  // Hover mirrors the keyboard-selected look so the affordance is familiar.
  const highlighted = isSelected || hover

  let label: React.ReactNode
  if (highlighted) {
    label = color ? (
      <Text backgroundColor={color} color="inverseText" bold={isViewed}>
        @{name}
      </Text>
    ) : (
      <Text color="background" inverse bold={isViewed}>
        @{name}
      </Text>
    )
  } else if (isIdle) {
    label = (
      <Text dimColor bold={isViewed}>
        @{name}
      </Text>
    )
  } else if (isViewed) {
    label = (
      <Text color={color} bold>
        @{name}
      </Text>
    )
  } else {
    label = (
      <Text color={color} dimColor={!color}>
        @{name}
      </Text>
    )
  }

  if (!onClick) return label
  return (
    <Box
      onClick={onClick}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
    >
      {label}
    </Box>
  )
}

function SummaryPill({
  selected,
  onClick,
  children,
}: {
  selected: boolean
  onClick?: () => void
  children: React.ReactNode
}): React.ReactNode {
  const [hover, setHover] = useState(false)
  const label = (
    <Text color="background" inverse={selected || hover}>
      {children}
    </Text>
  )
  if (!onClick) return label
  return (
    <Box
      onClick={onClick}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
    >
      {label}
    </Box>
  )
}

function getAgentThemeColor(
  colorName: string | undefined,
): keyof Theme | undefined {
  if (!colorName) return undefined
  if (AGENT_COLORS.includes(colorName as AgentColorName)) {
    return AGENT_COLOR_TO_THEME_COLOR[colorName as AgentColorName]
  }
  return undefined
}
