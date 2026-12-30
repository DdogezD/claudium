import { feature } from 'bun:bundle'
import figures from 'figures'
import React, {
  type ReactNode,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
} from 'react'
import { isCoordinatorMode } from 'src/coordinator/coordinatorMode.js'
import { useTerminalSize } from 'src/hooks/useTerminalSize.js'
import { useAppState, useSetAppState } from 'src/state/AppState.js'
import {
  enterTeammateView,
  exitTeammateView,
} from 'src/state/teammateViewHelpers.js'
import {
  MemoryConsolidationTask,
  type MemoryConsolidationTaskState,
} from 'src/tasks/MemoryConsolidationTask/MemoryConsolidationTask.js'
import { InProcessTeammateTask } from 'src/tasks/InProcessTeammateTask/InProcessTeammateTask.js'
import type { InProcessTeammateTaskState } from 'src/tasks/InProcessTeammateTask/types.js'
import type { LocalAgentTaskState } from 'src/tasks/LocalAgentTask/LocalAgentTask.js'
import { LocalAgentTask } from 'src/tasks/LocalAgentTask/LocalAgentTask.js'
import type { LocalShellTaskState } from 'src/tasks/LocalShellTask/guards.js'
import { LocalShellTask } from 'src/tasks/LocalShellTask/LocalShellTask.js'
// Type import is erased at build time — safe even though module is ant-gated.
import type { LocalWorkflowTaskState } from 'src/tasks/LocalWorkflowTask/LocalWorkflowTask.js'
import type { MonitorMcpTaskState } from 'src/tasks/MonitorMcpTask/MonitorMcpTask.js'
import {
  type BackgroundTaskState,
  isBackgroundTask,
  type TaskState,
} from 'src/tasks/types.js'
import type { DeepImmutable } from 'src/types/utils.js'
import { intersperse } from 'src/utils/array.js'
import { TEAM_LEAD_NAME } from 'src/utils/swarm/constants.js'
import type { CommandResultDisplay } from '../../commands.js'
import { useRegisterOverlay } from '../../context/overlayContext.js'
import {
  clearGoal,
  getGoal,
  goalKindLabel,
  pauseGoal,
  subscribeGoalChanges,
} from '../../services/goal/goalState.js'
import { useSyncExternalStore } from 'react'
import type { KeyboardEvent } from '../../ink/events/keyboard-event.js'
import { Box, Text } from '../../ink.js'
import { useHintAction } from '../../keybindings/useHintAction.js'
import { useKeybindings } from '../../keybindings/useKeybinding.js'
import { useShortcutDisplay } from '../../keybindings/useShortcutDisplay.js'
import { count } from '../../utils/array.js'
import { Dialog } from '../design-system/Dialog.js'
import { closeHint, type HintEntry } from '../design-system/DialogHints.js'
import { AsyncAgentDetailDialog } from './AsyncAgentDetailDialog.js'
import { BackgroundTask as BackgroundTaskComponent } from './BackgroundTask.js'
import { MemoryConsolidationDetailDialog } from './MemoryConsolidationDetailDialog.js'
import { GoalDetailDialog } from './GoalDetailDialog.js'
import { GOAL_TASK_ITEM_ID, buildGoalTaskItem, type GoalTaskItem } from './goalTaskItem.js'
import { InProcessTeammateDetailDialog } from './InProcessTeammateDetailDialog.js'
import { ShellDetailDialog } from './ShellDetailDialog.js'

type ViewState = { mode: 'list' } | { mode: 'detail'; itemId: string }

type Props = {
  onDone: (
    result?: string,
    options?: {
      display?: CommandResultDisplay
      nextInput?: string
      submitNextInput?: boolean
    },
  ) => void
  initialDetailTaskId?: string
}

type ListItem =
  | {
      id: string
      type: 'local_bash'
      label: string
      status: string
      task: DeepImmutable<LocalShellTaskState>
    }
  | {
      id: string
      type: 'local_agent'
      label: string
      status: string
      task: DeepImmutable<LocalAgentTaskState>
    }
  | {
      id: string
      type: 'in_process_teammate'
      label: string
      status: string
      task: DeepImmutable<InProcessTeammateTaskState>
    }
  | {
      id: string
      type: 'local_workflow'
      label: string
      status: string
      task: DeepImmutable<LocalWorkflowTaskState>
    }
  | {
      id: string
      type: 'monitor_mcp'
      label: string
      status: string
      task: DeepImmutable<MonitorMcpTaskState>
    }
  | {
      id: string
      type: 'memory_consolidation'
      label: string
      status: string
      task: DeepImmutable<MemoryConsolidationTaskState>
    }
  | {
      id: string
      type: 'leader'
      label: string
      status: 'running'
    }
  | GoalTaskItem

// Helper to get filtered background tasks (excludes foregrounded local_agent)
function getSelectableTasks(
  tasks: Record<string, TaskState> | undefined,
  foregroundedTaskId: string | undefined,
): TaskState[] {
  const backgroundTasks = Object.values(tasks ?? {}).filter(isBackgroundTask)
  return backgroundTasks.filter(
    task => !(task.type === 'local_agent' && task.id === foregroundedTaskId),
  )
}

export function TasksDialog({
  onDone,
  initialDetailTaskId,
}: Props): React.ReactNode {
  const tasks = useAppState(s => s.tasks)
  const foregroundedTaskId = useAppState(s => s.foregroundedTaskId)
  const showSpinnerTree = useAppState(s => s.expandedView) === 'teammates'
  const setAppState = useSetAppState()
  const killAgentsShortcut = useShortcutDisplay(
    'chat:killAgents',
    'Chat',
    'ctrl+x ctrl+k',
  )
  const typedTasks = tasks as Record<string, TaskState> | undefined
  const sessionGoal = useSyncExternalStore(subscribeGoalChanges, () => getGoal())
  const goalItem = buildGoalTaskItem(sessionGoal)
  const [goalClearConfirm, setGoalClearConfirm] = useState(false)

  // Track if we skipped list view on mount (for back button behavior)
  const skippedListOnMount = useRef(false)

  // Compute initial view state - skip list if caller provided a specific task,
  // or if there's exactly one task
  const [viewState, setViewState] = useState<ViewState>(() => {
    if (initialDetailTaskId) {
      skippedListOnMount.current = true
      return { mode: 'detail', itemId: initialDetailTaskId }
    }
    const allItems = getSelectableTasks(
      typedTasks,
      foregroundedTaskId,
    )
    const initialCount = allItems.length + (buildGoalTaskItem(getGoal()) ? 1 : 0)
    if (initialCount === 1) {
      skippedListOnMount.current = true
      if (allItems.length === 0) {
        return { mode: 'detail', itemId: GOAL_TASK_ITEM_ID }
      }
      return { mode: 'detail', itemId: allItems[0]!.id }
    }
    return { mode: 'list' }
  })
  const [selectedIndex, setSelectedIndex] = useState<number>(0)

  // Register as modal overlay so parent Chat keybindings (up/down for history)
  // are deactivated while this dialog is open
  useRegisterOverlay('tasks-dialog')

  // Memoize the sorted and categorized items together to ensure stable references
  const {
    bashTasks,
    agentTasks,
    teammateTasks,
    workflowTasks,
    mcpMonitors,
    consolidationTasks,
    allSelectableItems,
  } = useMemo(() => {
    // Filter to only show running/pending background tasks, matching the status bar count
    const backgroundTasks = Object.values(typedTasks ?? {}).filter(
      isBackgroundTask,
    )
    const allItems = backgroundTasks.map(toListItem)
    const sorted = allItems.sort((a, b) => {
      const aStatus = a.status
      const bStatus = b.status
      if (aStatus === 'running' && bStatus !== 'running') return -1
      if (aStatus !== 'running' && bStatus === 'running') return 1
      const aTime = 'task' in a ? a.task.startTime : 0
      const bTime = 'task' in b ? b.task.startTime : 0
      return bTime - aTime
    })
    const bash = sorted.filter(item => item.type === 'local_bash')
    // Exclude foregrounded task - it's being viewed in the main UI, not a background task
    const agent = sorted.filter(
      item => item.type === 'local_agent' && item.id !== foregroundedTaskId,
    )
    const workflows = sorted.filter(item => item.type === 'local_workflow')
    const monitorMcp = sorted.filter(item => item.type === 'monitor_mcp')
    const consolidationTasks = sorted.filter(
      item => item.type === 'memory_consolidation',
    )
    // In spinner-tree mode, exclude teammates from the dialog (they appear in the tree)
    const teammates = showSpinnerTree
      ? []
      : sorted.filter(item => item.type === 'in_process_teammate')
    // Add leader entry when there are teammates, so users can foreground back to leader
    const leaderItem: ListItem[] =
      teammates.length > 0
        ? [
            {
              id: '__leader__',
              type: 'leader',
              label: `@${TEAM_LEAD_NAME}`,
              status: 'running',
            },
          ]
        : []
    return {
      bashTasks: bash,
      agentTasks: agent,
      workflowTasks: workflows,
      mcpMonitors: monitorMcp,
      consolidationTasks,
      goalItem,
      teammateTasks: [...leaderItem, ...teammates],
      // Order MUST match JSX render order (goal \u2192 teammates \u2192 bash \u2192 monitorMcp \u2192
      // agent \u2192 workflows \u2192 consolidation) so \u2193/\u2191 navigation moves the cursor
      // visually downward.
      allSelectableItems: [
        ...(goalItem ? [goalItem] : []),
        ...leaderItem,
        ...teammates,
        ...bash,
        ...monitorMcp,
        ...agent,
        ...workflows,
        ...consolidationTasks,
      ],
    }
  }, [typedTasks, foregroundedTaskId, showSpinnerTree, goalItem])

  const currentSelection = allSelectableItems[selectedIndex] ?? null

  // Use configurable keybindings for standard navigation and confirm/cancel.
  // confirm:no is handled by Dialog's onCancel prop.
  useKeybindings(
    {
      'confirm:previous': () => setSelectedIndex(prev => Math.max(0, prev - 1)),
      'confirm:next': () =>
        setSelectedIndex(prev =>
          Math.min(allSelectableItems.length - 1, prev + 1),
        ),
      'confirm:yes': () => {
        const current = allSelectableItems[selectedIndex]
        if (current) {
          if (current.type === 'leader') {
            exitTeammateView(setAppState)
            onDone('Viewing leader', { display: 'system' })
          } else {
            setViewState({ mode: 'detail', itemId: current.id })
          }
        }
      },
    },
    { context: 'Confirmation', isActive: viewState.mode === 'list' },
  )

  // Component-specific shortcuts (x=stop tasks / pause goal, f=foreground,
  // right=zoom) shown in UI. These are task-type and status dependent, not
  // standard dialog keybindings.
  // Extracted so the clickable input-guide hints run the same handlers as keys.
  const handleCancel = () =>
    onDone('Tasks dialog dismissed', { display: 'system' })
  const currentListSelection = allSelectableItems[selectedIndex]
  const openSelected = () => {
    const current = currentListSelection
    if (!current) return
    if (current.type === 'leader') {
      exitTeammateView(setAppState)
      onDone('Viewing leader', { display: 'system' })
    } else {
      setViewState({ mode: 'detail', itemId: current.id })
    }
  }
  const foregroundSelected = () => {
    const current = currentListSelection
    if (!current) return
    if (current.type === 'in_process_teammate' && current.status === 'running') {
      enterTeammateView(current.id, setAppState)
      onDone('Viewing teammate', { display: 'system' })
    } else if (current.type === 'leader') {
      exitTeammateView(setAppState)
      onDone('Viewing leader', { display: 'system' })
    }
  }
  const resumeSelectedGoal = () => {
    const current = currentListSelection
    if (current?.type === 'goal' && current.status === 'paused') {
      onDone(undefined, {
        display: 'skip',
        nextInput: '/goal resume',
        submitNextInput: true,
      })
    }
  }
  const editSelectedGoal = () => {
    const current = currentListSelection
    if (
      current?.type === 'goal' &&
      current.kind !== 'plan' &&
      current.status !== 'paused'
    ) {
      onDone(undefined, {
        display: 'skip',
        nextInput: `/goal ${current.goal.condition}`,
      })
    }
  }
  const stopSelected = () => {
    const current = currentListSelection
    if (!current) return
    if (current.type === 'local_bash' && current.status === 'running') {
      void killShellTask(current.id)
    } else if (current.type === 'local_agent' && current.status === 'running') {
      void killAgentTask(current.id)
    } else if (
      current.type === 'in_process_teammate' &&
      current.status === 'running'
    ) {
      void killTeammateTask(current.id)
    } else if (
      current.type === 'memory_consolidation' &&
      current.status === 'running'
    ) {
      void killConsolidationTask(current.id)
    }
  }
  const pauseSelectedGoal = () => {
    const current = currentListSelection
    if (current?.type !== 'goal' || current.status === 'paused') return
    pauseGoal(undefined, 'Stopped from /tasks')
    onDone(
      `${goalKindLabel(current.goal) === 'plan' ? 'Plan' : 'Goal'} paused. Run /goal resume to continue.`,
      { display: 'system' },
    )
  }
  const clearSelectedGoal = () => {
    const current = currentListSelection
    if (current?.type !== 'goal') return
    if (!goalClearConfirm) {
      setGoalClearConfirm(true)
      return
    }
    setGoalClearConfirm(false)
    const noun = goalKindLabel(current.goal)
    clearGoal()
    onDone(`${noun === 'plan' ? 'Plan' : 'Goal'} cleared.`, {
      display: 'system',
    })
  }
  const killAllAgentsShortcutAction = useHintAction(
    'chat:killAgents',
    'Chat',
  )

  const handleKeyDown = (e: KeyboardEvent) => {
    // Only handle input when in list mode
    if (viewState.mode !== 'list') return

    if (e.key === 'left') {
      // Handled by Dialog's useBackKey (← back is close on this root list).
      e.preventDefault()
      return
    }

    // Compute current selection at the time of the key press
    const currentSelection = allSelectableItems[selectedIndex]
    if (!currentSelection) return // everything below requires a selection

    if (e.key === 'x') {
      e.preventDefault()
      if (currentSelection.type === 'goal') {
        clearSelectedGoal()
      } else {
        stopSelected()
      }
    } else {
      setGoalClearConfirm(false)
    }

    if (e.key === 'p' && currentSelection.type === 'goal') {
      e.preventDefault()
      pauseSelectedGoal()
      return
    }

    if (e.key === 'r' && currentSelection.type === 'goal') {
      e.preventDefault()
      resumeSelectedGoal()
      return
    }

    if (
      e.key === 'e' &&
      currentSelection.type === 'goal' &&
      currentSelection.kind !== 'plan'
    ) {
      e.preventDefault()
      editSelectedGoal()
      return
    }

    if (e.key === 'f') {
      e.preventDefault?.()
      foregroundSelected()
    }
  }

  async function killShellTask(taskId: string): Promise<void> {
    await LocalShellTask.kill(taskId, setAppState)
  }

  async function killAgentTask(taskId: string): Promise<void> {
    await LocalAgentTask.kill(taskId, setAppState)
  }

  async function killTeammateTask(taskId: string): Promise<void> {
    await InProcessTeammateTask.kill(taskId, setAppState)
  }

  async function killConsolidationTask(taskId: string): Promise<void> {
    await MemoryConsolidationTask.kill(taskId, setAppState)
  }

  // Wrap onDone in useEffectEvent to get a stable reference that always calls
  // the current onDone callback without causing the effect to re-fire.
  const onDoneEvent = useEffectEvent(onDone)

  useEffect(() => {
    if (viewState.mode !== 'list' && viewState.itemId !== GOAL_TASK_ITEM_ID) {
      const task = (typedTasks ?? {})[viewState.itemId]
      // Workflow tasks get a grace: their detail view stays open through
      // completion so the user sees the final state before eviction.
      if (
        !task ||
        (task.type !== 'local_workflow' && !isBackgroundTask(task))
      ) {
        // Task was removed or is no longer a background task (e.g. killed).
        // If we skipped the list on mount, close the dialog entirely.
        if (skippedListOnMount.current) {
          onDoneEvent('Tasks dialog dismissed', {
            display: 'system',
          })
        } else {
          setViewState({ mode: 'list' })
        }
      }
    }

    const totalItems = allSelectableItems.length
    if (selectedIndex >= totalItems && totalItems > 0) {
      setSelectedIndex(totalItems - 1)
    }
  }, [viewState, typedTasks, selectedIndex, allSelectableItems, onDoneEvent])

  // Helper to go back to list view (or close dialog if we skipped list on
  // mount AND there's still only ≤1 item). Checking current count prevents
  // the stale-state trap: if you opened with 1 task (auto-skipped to detail),
  // then a second task started, 'back' should show the list — not close.
  const goBackToList = () => {
    if (skippedListOnMount.current && allSelectableItems.length <= 1) {
      onDone('Tasks dialog dismissed', { display: 'system' })
    } else {
      skippedListOnMount.current = false
      setViewState({ mode: 'list' })
    }
  }

  // Goal detail view (the goal is not a background task in AppState.tasks).
  if (viewState.mode !== 'list' && viewState.itemId === GOAL_TASK_ITEM_ID) {
    if (!goalItem) {
      return null
    }
    const noun = goalKindLabel(goalItem.goal)
    return (
      <GoalDetailDialog
        goal={goalItem.goal}
        onDone={onDone}
        onBack={goBackToList}
        onEditGoal={
          noun === 'plan'
            ? undefined
            : condition => {
                onDone(undefined, {
                  display: 'skip',
                  nextInput: `/goal ${condition}`,
                })
              }
        }
        onResume={
          goalItem.status === 'paused'
            ? () => {
                onDone(undefined, {
                  display: 'skip',
                  nextInput: '/goal resume',
                  submitNextInput: true,
                })
              }
            : undefined
        }
        onPause={
          goalItem.status === 'active'
            ? () => {
                pauseGoal(undefined, 'Stopped from /tasks')
                onDone(
                  `${noun === 'plan' ? 'Plan' : 'Goal'} paused. Run /goal resume to continue.`,
                  { display: 'system' },
                )
              }
            : undefined
        }
        onClear={() => {
          clearGoal()
          onDone(`${noun === 'plan' ? 'Plan' : 'Goal'} cleared.`, {
            display: 'system',
          })
        }}
      />
    )
  }

  // If an item is selected, show the appropriate view
  if (viewState.mode !== 'list' && typedTasks) {
    const task = typedTasks[viewState.itemId]
    if (!task) {
      return null
    }

    // Detail mode - show appropriate detail dialog
    switch (task.type) {
      case 'local_bash':
        return (
          <ShellDetailDialog
            shell={task}
            onDone={onDone}
            onKillShell={() => void killShellTask(task.id)}
            onBack={goBackToList}
            key={`shell-${task.id}`}
          />
        )
      case 'local_agent':
        return (
          <AsyncAgentDetailDialog
            agent={task}
            onDone={onDone}
            onKillAgent={() => void killAgentTask(task.id)}
            onBack={goBackToList}
            key={`agent-${task.id}`}
          />
        )
      case 'in_process_teammate':
        return (
          <InProcessTeammateDetailDialog
            teammate={task}
            onDone={onDone}
            onKill={
              task.status === 'running'
                ? () => void killTeammateTask(task.id)
                : undefined
            }
            onBack={goBackToList}
            onForeground={
              task.status === 'running'
                ? () => {
                    enterTeammateView(task.id, setAppState)
                    onDone('Viewing teammate', { display: 'system' })
                  }
                : undefined
            }
            key={`teammate-${task.id}`}
          />
        )
      case 'memory_consolidation':
        return (
          <MemoryConsolidationDetailDialog
            task={task}
            onDone={() =>
              onDone('Tasks dialog dismissed', {
                display: 'system',
              })
            }
            onBack={goBackToList}
            onKill={
              task.status === 'running'
                ? () => void killConsolidationTask(task.id)
                : undefined
            }
            key={`consolidation-${task.id}`}
          />
        )
    }
  }

  const runningBashCount = count(bashTasks, _ => _.status === 'running')
  const runningAgentCount = count(agentTasks, _ => _.status === 'running')
  const runningTeammateCount = count(teammateTasks, _ => _.status === 'running')
  const subtitle = intersperse(
    [
      ...(goalItem
        ? [
            <Text key="goal">
              {goalItem.kind === 'plan' ? 'Plan' : 'Goal'}{' '}
              {goalItem.status === 'paused' ? 'paused' : 'active'}
            </Text>,
          ]
        : []),
      ...(runningTeammateCount > 0
        ? [
            <Text key="teammates">
              {runningTeammateCount}{' '}
              {runningTeammateCount !== 1 ? 'team agents' : 'team agent'}
            </Text>,
          ]
        : []),
      ...(runningBashCount > 0
        ? [
            <Text key="shells">
              {runningBashCount}{' '}
              {runningBashCount !== 1 ? 'active shells' : 'active shell'}
            </Text>,
          ]
        : []),
      ...(runningAgentCount > 0
        ? [
            <Text key="agents">
              {runningAgentCount}{' '}
              {runningAgentCount !== 1 ? 'active agents' : 'active agent'}
            </Text>,
          ]
        : []),
    ],
    index => <Text key={`separator-${index}`}> · </Text>,
  )

  const hints: HintEntry[] = [
    { shortcut: '↑/↓', action: 'select', kind: 'navigate' },
    {
      shortcut: 'Enter',
      action: 'view',
      kind: 'action',
      onClick: openSelected,
    },
    ...(currentSelection?.type === 'in_process_teammate' &&
    currentSelection.status === 'running'
      ? [
          {
            shortcut: 'f',
            action: 'foreground',
            kind: 'action' as const,
            onClick: foregroundSelected,
          },
        ]
      : []),
    ...(currentSelection?.type === 'goal' &&
    currentSelection.status === 'paused'
      ? [
          {
            shortcut: 'r',
            action: 'resume',
            kind: 'action' as const,
            onClick: resumeSelectedGoal,
          },
        ]
      : []),
    ...(currentSelection?.type === 'goal' &&
    currentSelection.status !== 'paused'
      ? [
          {
            shortcut: 'p',
            action: 'pause',
            kind: 'action' as const,
            onClick: pauseSelectedGoal,
          },
        ]
      : []),
    ...(currentSelection?.type === 'goal' &&
    currentSelection.status !== 'paused' &&
    currentSelection.kind !== 'plan'
      ? [
          {
            shortcut: 'e',
            action: 'edit goal',
            kind: 'action' as const,
            onClick: editSelectedGoal,
          },
        ]
      : []),
    ...(currentSelection?.type === 'goal' && goalClearConfirm
      ? [
          {
            shortcut: 'x',
            action: 'confirm clear',
            kind: 'action' as const,
            onClick: clearSelectedGoal,
          },
        ]
      : []),
    ...(currentSelection?.type === 'goal' && !goalClearConfirm
      ? [
          {
            shortcut: 'x',
            action: 'clear',
            kind: 'action' as const,
            onClick: clearSelectedGoal,
          },
        ]
      : []),
    ...((currentSelection?.type === 'local_bash' ||
      currentSelection?.type === 'local_agent' ||
      currentSelection?.type === 'in_process_teammate' ||
      currentSelection?.type === 'local_workflow' ||
      currentSelection?.type === 'monitor_mcp' ||
      currentSelection?.type === 'memory_consolidation') &&
    currentSelection.status === 'running'
      ? [
          {
            shortcut: 'x',
            action: 'stop',
            kind: 'action' as const,
            onClick: stopSelected,
          },
        ]
      : []),
    ...(agentTasks.some(t => t.status === 'running')
      ? [
          {
            shortcut: killAgentsShortcut,
            action: 'stop all agents',
            kind: 'action' as const,
            onClick: killAllAgentsShortcutAction,
          },
        ]
      : []),
    closeHint({ onClick: handleCancel }),
  ]

  return (
    <Box
      flexDirection="column"
      tabIndex={0}
      autoFocus
      onKeyDown={handleKeyDown}
    >
      <Dialog
        title="Tasks"
        subtitle={<>{subtitle}</>}
        onCancel={handleCancel}
        color="background"
        hints={hints}
      >
        {allSelectableItems.length === 0 ? (
          <Text dimColor>No tasks or goals</Text>
        ) : (
          <Box flexDirection="column">
            {goalItem && (
              <Box flexDirection="column" marginBottom={teammateTasks.length > 0 || bashTasks.length > 0 || agentTasks.length > 0 || workflowTasks.length > 0 || mcpMonitors.length > 0 || consolidationTasks.length > 0 ? 1 : 0}>
                <Text dimColor>
                  <Text bold>
                    {'  '}
                    {goalItem.kind === 'plan' ? 'Plan' : 'Goal'}
                  </Text>
                </Text>
                <Box flexDirection="column">
                  <Box flexDirection="row">
                    <Text
                      dimColor={
                        isCoordinatorMode() &&
                        goalItem.id === currentSelection?.id
                      }
                    >
                      {goalItem.id === currentSelection?.id
                        ? figures.pointer + ' '
                        : '  '}
                    </Text>
                    <Text
                      color={
                        goalItem.id === currentSelection?.id &&
                        !isCoordinatorMode()
                          ? 'suggestion'
                          : undefined
                      }
                    >
                      <Text bold>{goalItem.label}</Text>
                      <Text dimColor>
                        {' · '}
                        {goalItem.status === 'paused' ? 'paused' : 'active'}
                        {goalClearConfirm ? ' · press x again to clear' : ''}
                      </Text>
                    </Text>
                  </Box>
                </Box>
              </Box>
            )}
            {teammateTasks.length > 0 && (
              <Box flexDirection="column">
                {(bashTasks.length > 0 || agentTasks.length > 0) && (
                  <Text dimColor>
                    <Text bold>{'  '}Team agents</Text> (
                    {count(teammateTasks, i => i.type !== 'leader')})
                  </Text>
                )}
                <Box flexDirection="column">
                  <TeammateTaskGroups
                    teammateTasks={teammateTasks}
                    currentSelectionId={currentSelection?.id}
                  />
                </Box>
              </Box>
            )}

            {bashTasks.length > 0 && (
              <Box
                flexDirection="column"
                marginTop={teammateTasks.length > 0 ? 1 : 0}
              >
                {(teammateTasks.length > 0 || agentTasks.length > 0) && (
                  <Text dimColor>
                    <Text bold>{'  '}Shells</Text> ({bashTasks.length})
                  </Text>
                )}
                <Box flexDirection="column">
                  {bashTasks.map(item => (
                    <Item
                      key={item.id}
                      item={item}
                      isSelected={item.id === currentSelection?.id}
                    />
                  ))}
                </Box>
              </Box>
            )}

            {mcpMonitors.length > 0 && (
              <Box
                flexDirection="column"
                marginTop={
                  teammateTasks.length > 0 || bashTasks.length > 0 ? 1 : 0
                }
              >
                <Text dimColor>
                  <Text bold>{'  '}Monitors</Text> ({mcpMonitors.length})
                </Text>
                <Box flexDirection="column">
                  {mcpMonitors.map(item => (
                    <Item
                      key={item.id}
                      item={item}
                      isSelected={item.id === currentSelection?.id}
                    />
                  ))}
                </Box>
              </Box>
            )}

            {agentTasks.length > 0 && (
              <Box
                flexDirection="column"
                marginTop={
                  teammateTasks.length > 0 ||
                  bashTasks.length > 0 ||
                  mcpMonitors.length > 0
                    ? 1
                    : 0
                }
              >
                <Text dimColor>
                  <Text bold>{'  '}Agents</Text> ({agentTasks.length})
                </Text>
                <Box flexDirection="column">
                  {agentTasks.map(item => (
                    <Item
                      key={item.id}
                      item={item}
                      isSelected={item.id === currentSelection?.id}
                    />
                  ))}
                </Box>
              </Box>
            )}

            {workflowTasks.length > 0 && (
              <Box
                flexDirection="column"
                marginTop={
                  teammateTasks.length > 0 ||
                  bashTasks.length > 0 ||
                  mcpMonitors.length > 0 ||
                  agentTasks.length > 0
                    ? 1
                    : 0
                }
              >
                <Text dimColor>
                  <Text bold>{'  '}Workflows</Text> ({workflowTasks.length})
                </Text>
                <Box flexDirection="column">
                  {workflowTasks.map(item => (
                    <Item
                      key={item.id}
                      item={item}
                      isSelected={item.id === currentSelection?.id}
                    />
                  ))}
                </Box>
              </Box>
            )}

            {consolidationTasks.length > 0 && (
              <Box
                flexDirection="column"
                marginTop={
                  teammateTasks.length > 0 ||
                  bashTasks.length > 0 ||
                  mcpMonitors.length > 0 ||
                  agentTasks.length > 0 ||
                  workflowTasks.length > 0
                    ? 1
                    : 0
                }
              >
                <Box flexDirection="column">
                  {consolidationTasks.map(item => (
                    <Item
                      key={item.id}
                      item={item}
                      isSelected={item.id === currentSelection?.id}
                    />
                  ))}
                </Box>
              </Box>
            )}
          </Box>
        )}
      </Dialog>
    </Box>
  )
}

function toListItem(task: BackgroundTaskState): ListItem {
  switch (task.type) {
    case 'local_bash':
      return {
        id: task.id,
        type: 'local_bash',
        label: task.kind === 'monitor' ? task.description : task.command,
        status: task.status,
        task,
      }
    case 'local_agent':
      return {
        id: task.id,
        type: 'local_agent',
        label: task.description,
        status: task.status,
        task,
      }
    case 'in_process_teammate':
      return {
        id: task.id,
        type: 'in_process_teammate',
        label: `@${task.identity.agentName}`,
        status: task.status,
        task,
      }
    case 'local_workflow':
      return {
        id: task.id,
        type: 'local_workflow',
        label: task.summary ?? task.description,
        status: task.status,
        task,
      }
    case 'monitor_mcp':
      return {
        id: task.id,
        type: 'monitor_mcp',
        label: task.description,
        status: task.status,
        task,
      }
    case 'memory_consolidation':
      return {
        id: task.id,
        type: 'memory_consolidation',
        label: task.description,
        status: task.status,
        task,
      }
  }
}

function Item({
  item,
  isSelected,
}: {
  item: ListItem
  isSelected: boolean
}): ReactNode {
  const { columns } = useTerminalSize()
  // Dialog border (2) + padding (2) + pointer prefix (2) + name/status overhead (~20)
  const maxActivityWidth = Math.max(30, columns - 26)
  // In coordinator mode, use grey pointer instead of blue
  const useGreyPointer = isCoordinatorMode()

  return (
    <Box flexDirection="row">
      <Text dimColor={useGreyPointer && isSelected}>
        {isSelected ? figures.pointer + ' ' : '  '}
      </Text>
      <Text color={isSelected && !useGreyPointer ? 'suggestion' : undefined}>
        {item.type === 'leader' ? (
          <Text>@{TEAM_LEAD_NAME}</Text>
        ) : item.type === 'goal' ? (
          <Text>{item.label}</Text>
        ) : (
          <BackgroundTaskComponent
            task={item.task}
            maxActivityWidth={maxActivityWidth}
          />
        )}
      </Text>
    </Box>
  )
}

function TeammateTaskGroups({
  teammateTasks,
  currentSelectionId,
}: {
  teammateTasks: ListItem[]
  currentSelectionId: string | undefined
}): ReactNode {
  // Separate leader from teammates, group teammates by team
  const leaderItems = teammateTasks.filter(i => i.type === 'leader')
  const teammateItems = teammateTasks.filter(
    i => i.type === 'in_process_teammate',
  )
  const teams = new Map<string, typeof teammateItems>()
  for (const item of teammateItems) {
    const teamName = item.task.identity.teamName
    const group = teams.get(teamName)
    if (group) {
      group.push(item)
    } else {
      teams.set(teamName, [item])
    }
  }
  const teamEntries = [...teams.entries()]
  return (
    <>
      {teamEntries.map(([teamName, items]) => {
        const memberCount = items.length + leaderItems.length
        return (
          <Box key={teamName} flexDirection="column">
            <Text dimColor>
              {'  '}Team: {teamName} ({memberCount})
            </Text>
            {/* Render leader first within each team */}
            {leaderItems.map(item => (
              <Item
                key={`${item.id}-${teamName}`}
                item={item}
                isSelected={item.id === currentSelectionId}
              />
            ))}
            {items.map(item => (
              <Item
                key={item.id}
                item={item}
                isSelected={item.id === currentSelectionId}
              />
            ))}
          </Box>
        )
      })}
    </>
  )
}
