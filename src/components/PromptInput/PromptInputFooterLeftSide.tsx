// biome-ignore-all assist/source/organizeImports: ANT-ONLY import markers must not be reordered
import { Box, Text } from '../../ink.js'
import * as React from 'react'
import {
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import type { VimMode, PromptInputMode } from '../../types/textInputTypes.js'
import type { ToolPermissionContext } from '../../Tool.js'
import { isVimModeEnabled } from './utils.js'
import { useShortcutDisplay } from '../../keybindings/useShortcutDisplay.js'
import {
  isDefaultMode,
  permissionModeSymbol,
  permissionModeTitle,
  getModeColor,
} from '../../utils/permissions/PermissionMode.js'
import { BackgroundTaskStatus } from '../tasks/BackgroundTaskStatus.js'
import { isBackgroundTask } from '../../tasks/types.js'
import { count } from '../../utils/array.js'
import { shouldHideTasksFooter } from '../tasks/taskStatusUtils.js'
import { isAgentSwarmsEnabled } from '../../utils/agentSwarmsEnabled.js'
import { TeamStatus } from '../teams/TeamStatus.js'
import {
  getGoal,
  goalKindLabel,
  subscribeGoalChanges,
} from '../../services/goal/goalState.js'
import { useSyncExternalStore } from 'react'
import { isInProcessEnabled } from '../../utils/swarm/backends/registry.js'
import { useAppState, useSetAppState } from 'src/state/AppState.js'
import HistorySearchInput from './HistorySearchInput.js'
import { KeyboardShortcutHint } from '../design-system/KeyboardShortcutHint.js'
import { HintRow, HintText } from '../design-system/HintBar.js'
import { useHintAction } from '../../keybindings/useHintAction.js'
import { exitTeammateView } from '../../state/teammateViewHelpers.js'
import { useTasksV2 } from '../../hooks/useTasksV2.js'
import { isFullscreenEnvEnabled } from '../../utils/fullscreen.js'
import { isXtermJs } from '../../ink/terminal.js'
import { useHasSelection, useSelection } from '../../ink/hooks/use-selection.js'
import { getGlobalConfig } from '../../utils/config.js'
import { getPlatform } from '../../utils/platform.js'

const MODE_HINT_DURATION_MS = 5000

type Props = {
  exitMessage: {
    show: boolean
    key?: string
  }
  vimMode: VimMode | undefined
  mode: PromptInputMode
  toolPermissionContext: ToolPermissionContext
  suppressHint: boolean
  isLoading: boolean
  showMemoryTypeSelector?: boolean
  goalSelected: boolean
  tasksSelected: boolean
  teamsSelected: boolean
  tmuxSelected: boolean
  teammateFooterIndex?: number
  isPasting?: boolean
  isSearching: boolean
  historyQuery: string
  setHistoryQuery: (query: string) => void
  historyFailedMatch: boolean
  onOpenTasksDialog?: (taskId?: string) => void
  onToggleHelp?: () => void
}

export function PromptInputFooterLeftSide({
  exitMessage,
  vimMode,
  mode,
  toolPermissionContext,
  suppressHint,
  isLoading,
  goalSelected,
  tasksSelected,
  teamsSelected,
  tmuxSelected,
  teammateFooterIndex,
  isPasting,
  isSearching,
  historyQuery,
  setHistoryQuery,
  historyFailedMatch,
  onOpenTasksDialog,
  onToggleHelp,
}: Props): React.ReactNode {
  if (exitMessage.show) {
    return (
      <Text dimColor key="exit-message">
        Press {exitMessage.key} again to exit
      </Text>
    )
  }
  if (isPasting) {
    return (
      <Text dimColor key="pasting-message">
        Pasting text…
      </Text>
    )
  }

  const showVim = isVimModeEnabled() && vimMode === 'INSERT' && !isSearching

  return (
    <Box justifyContent="flex-start" gap={1}>
      {isSearching && (
        <HistorySearchInput
          value={historyQuery}
          onChange={setHistoryQuery}
          historyFailedMatch={historyFailedMatch}
        />
      )}
      {showVim ? (
        <Text dimColor key="vim-insert">
          -- INSERT --
        </Text>
      ) : null}
      <ModeIndicator
        mode={mode}
        toolPermissionContext={toolPermissionContext}
        showHint={!suppressHint && !showVim}
        isLoading={isLoading}
        goalSelected={goalSelected}
        tasksSelected={tasksSelected}
        teamsSelected={teamsSelected}
        teammateFooterIndex={teammateFooterIndex}
        tmuxSelected={tmuxSelected}
        onOpenTasksDialog={onOpenTasksDialog}
        onToggleHelp={onToggleHelp}
      />
    </Box>
  )
}

type ModeIndicatorProps = {
  mode: PromptInputMode
  toolPermissionContext: ToolPermissionContext
  showHint: boolean
  isLoading: boolean
  goalSelected: boolean
  tasksSelected: boolean
  teamsSelected: boolean
  tmuxSelected: boolean
  teammateFooterIndex?: number
  onOpenTasksDialog?: (taskId?: string) => void
  onToggleHelp?: () => void
}

function ModeIndicator({
  mode,
  toolPermissionContext,
  showHint,
  isLoading,
  goalSelected,
  tasksSelected,
  teamsSelected,
  tmuxSelected,
  teammateFooterIndex,
  onOpenTasksDialog,
  onToggleHelp,
}: ModeIndicatorProps): React.ReactNode {
  const modeCycleShortcut = useShortcutDisplay(
    'chat:cycleMode',
    'Chat',
    'shift+tab',
  )
  const tasks = useAppState(s => s.tasks)
  const teamContext = useAppState(s => s.teamContext)
  const viewSelectionMode = useAppState(s => s.viewSelectionMode)
  const viewingAgentTaskId = useAppState(s => s.viewingAgentTaskId)
  const expandedView = useAppState(s => s.expandedView)
  const showSpinnerTree = expandedView === 'teammates'
  const hasSelection = useHasSelection()
  const selGetState = useSelection().getState
  const runningTaskCount = useMemo(
    () =>
      count(
        Object.values(tasks),
        t => isBackgroundTask(t),
      ),
    [tasks],
  )
  const tasksV2 = useTasksV2()
  const hasTaskItems = tasksV2 !== undefined && tasksV2.length > 0
  const goal = useSyncExternalStore(subscribeGoalChanges, () => getGoal())
  const hasGoal = goal !== undefined && goal.status !== 'completed'
  const escShortcut = useShortcutDisplay(
    'chat:cancel',
    'Chat',
    'esc',
  ).toLowerCase()
  const todosShortcut = useShortcutDisplay(
    'app:toggleTodos',
    'Global',
    'ctrl+t',
  )
  const killAgentsShortcut = useShortcutDisplay(
    'chat:killAgents',
    'Chat',
    'ctrl+x ctrl+k',
  )
  const isKillAgentsConfirmShowing = useAppState(
    s => s.notifications.current?.key === 'kill-agents-confirm',
  )
  const setAppState = useSetAppState()
  const currentMode = toolPermissionContext?.mode
  // Clickable footer hints reuse the keyboard handlers so both paths behave
  // the same. Undefined outside a KeybindingProvider (isolated tests).
  const hintInterrupt = useHintAction('chat:cancel', 'Chat')
  const hintToggleTodos = useHintAction('app:toggleTodos', 'Global')
  const hintKillAgents = useHintAction('chat:killAgents', 'Chat')
  const hintCycleMode = useHintAction('chat:cycleMode', 'Chat')
  const [modeHover, setModeHover] = useState(false)
  const [modeHint, setModeHint] = useState({
    mode: currentMode,
    visible: true,
  })
  const modeHintVisible = modeHint.visible || modeHint.mode !== currentMode

  useEffect(() => {
    setModeHint({ mode: currentMode, visible: true })
    const timer = setTimeout(() => {
      setModeHint(prev =>
        prev.mode === currentMode ? { ...prev, visible: false } : prev,
      )
    }, MODE_HINT_DURATION_MS)
    return () => clearTimeout(timer)
  }, [currentMode])

  // Derive team info from teamContext (no filesystem I/O needed)
  // Match the same logic as TeamStatus to avoid trailing separator
  // In-process mode uses Shift+Down/Up navigation, not footer teams menu
  const hasTeams =
    isAgentSwarmsEnabled() &&
    !isInProcessEnabled() &&
    teamContext !== undefined &&
    count(Object.values(teamContext.teammates), t => t.name !== 'team-lead') > 0

  if (mode === 'bash') {
    return <Text color="bashBorder">! for bash mode</Text>
  }

  // Every mode (including default) gets a clickable label so mouse-only users
  // can cycle the permission mode without shift+tab.
  const hasModeLabel = currentMode !== undefined
  const viewedTask = viewingAgentTaskId ? tasks[viewingAgentTaskId] : undefined
  const isViewingTeammate =
    viewSelectionMode === 'viewing-agent' &&
    viewedTask?.type === 'in_process_teammate'
  const isViewingCompletedTeammate =
    isViewingTeammate && viewedTask != null && viewedTask.status !== 'running'
  const hasBackgroundTasks = runningTaskCount > 0 || isViewingTeammate

  // Count primary items (permission mode, background tasks, and teams)
  const primaryItemCount =
    (hasModeLabel ? 1 : 0) +
    (hasBackgroundTasks ? 1 : 0) +
    (hasTeams ? 1 : 0)

  // Hide the shift+tab hint when there are 2 primary items
  const shouldShowModeHint = primaryItemCount < 2

  // Check if we have in-process teammates (showing pills)
  // In spinner-tree mode, pills are disabled - teammates appear in the spinner tree instead
  const hasInProcessTeammates =
    !showSpinnerTree &&
    hasBackgroundTasks &&
    Object.values(tasks).some(t => t.type === 'in_process_teammate')
  const hasTeammatePills =
    hasInProcessTeammates || (!showSpinnerTree && isViewingTeammate)

  // Rendered before the tasks pill so a long pill label (e.g. ultraplan URL)
  // doesn't push the mode indicator off-screen. The label itself is the click
  // target (hover inverts), while the shortcut hint only explains the key and
  // fades a few seconds after a mode change or mount.
  const modeLabel = !currentMode
    ? ''
    : `${permissionModeSymbol(currentMode)} ${
        isDefaultMode(currentMode)
          ? 'manual approval'
          : permissionModeTitle(currentMode).toLowerCase()
      } on`
  const canCycleMode = !!hintCycleMode
  const modePart = currentMode ? (
    <Box
      flexDirection="row"
      onClick={hintCycleMode}
      onMouseEnter={canCycleMode ? () => setModeHover(true) : undefined}
      onMouseLeave={canCycleMode ? () => setModeHover(false) : undefined}
    >
      <Text
        color={getModeColor(currentMode)}
        inverse={modeHover && canCycleMode}
        key="mode"
      >
        {modeLabel}
      </Text>
      {shouldShowModeHint && modeHintVisible && (
        <>
          <Text dimColor> </Text>
          <KeyboardShortcutHint
            shortcut={modeCycleShortcut}
            action="cycle"
            parens
            dim
          />
        </>
      )}
    </Box>
  ) : null

  // Build parts array - exclude BackgroundTaskStatus when we have teammate pills
  // (teammate pills get their own row)
  const parts = [
    // BackgroundTaskStatus is NOT in parts — it renders as a Box sibling so
    // its click-target Box isn't nested inside the <Text wrap="truncate">
    // wrapper (reconciler throws on Box-in-Text).
    // Tmux pill (ant-only) — appears right after tasks in nav order
    ...(isAgentSwarmsEnabled() && hasTeams
      ? [
          <TeamStatus
            key="teams"
            teamsSelected={teamsSelected}
            showHint={showHint && !hasBackgroundTasks}
          />,
        ]
      : []),
  ]

  // Check if any in-process teammates exist (for hint text cycling)
  const hasAnyInProcessTeammates = Object.values(tasks).some(
    t => t.type === 'in_process_teammate' && t.status === 'running',
  )
  const hasRunningAgentTasks = Object.values(tasks).some(
    t => t.type === 'local_agent' && t.status === 'running',
  )

  // Get hint parts separately for potential second-line rendering
  const hintParts = showHint
    ? getSpinnerHintParts(
        isLoading,
        escShortcut,
        todosShortcut,
        killAgentsShortcut,
        hasTaskItems,
        expandedView,
        hasAnyInProcessTeammates,
        hasRunningAgentTasks,
        isKillAgentsConfirmShowing,
        hintInterrupt,
        hintToggleTodos,
        hintKillAgents,
      )
    : []

  if (isViewingCompletedTeammate) {
    parts.push(
      <KeyboardShortcutHint
        key="esc-return"
        shortcut={escShortcut}
        action="return to team lead"
        onClick={() => exitTeammateView(setAppState)}
      />,
    )
  } else if (!hasTeammatePills && showHint) {
    parts.push(...hintParts)
  }

  // Goal pill renders as a Box sibling next to tasks so its click-target Box
  // isn't nested inside <Text wrap="truncate">.
  const goalPart = hasGoal ? (
    <GoalStatusPill
      goal={goal}
      goalSelected={goalSelected}
      onClick={onOpenTasksDialog}
    />
  ) : null

  // When we have teammate pills, always render them on their own line above other parts
  if (hasTeammatePills) {
    // Don't append spinner hints when viewing a completed teammate —
    // the "esc to return to team lead" hint already replaces "esc to interrupt"
    const otherParts = [
      ...(modePart ? [modePart] : []),
      ...parts,
      ...(isViewingCompletedTeammate ? [] : hintParts),
    ]
    return (
      <Box flexDirection="column">
        <Box>
          <BackgroundTaskStatus
            tasksSelected={tasksSelected}
            isViewingTeammate={isViewingTeammate}
            teammateFooterIndex={teammateFooterIndex}
            isLeaderIdle={!isLoading}
            onOpenDialog={onOpenTasksDialog}
          />
        </Box>
        {goalPart && <Box>{goalPart}</Box>}
        {otherParts.length > 0 && (
          <Box>
            <HintRow parts={otherParts} />
          </Box>
        )}
      </Box>
    )
  }

  // Tasks pill renders as a Box sibling (not a parts entry) so its
  // click-target Box isn't nested inside <Text wrap="truncate"> — the
  // reconciler throws on Box-in-Text. Computed here so the empty-checks
  // below still treat "pill present" as non-empty.
  const tasksPart =
    hasBackgroundTasks &&
    !hasTeammatePills &&
    !shouldHideTasksFooter(tasks, showSpinnerTree) ? (
      <BackgroundTaskStatus
        tasksSelected={tasksSelected}
        isViewingTeammate={isViewingTeammate}
        teammateFooterIndex={teammateFooterIndex}
        isLeaderIdle={!isLoading}
        onOpenDialog={onOpenTasksDialog}
      />
    ) : null

  if (
    parts.length === 0 &&
    !goalPart &&
    !tasksPart &&
    (!modePart || isDefaultMode(currentMode)) &&
    showHint
  ) {
    parts.push(
      <KeyboardShortcutHint
        key="shortcuts-hint"
        shortcut="?"
        conjunction="for"
        action="shortcuts"
        onClick={onToggleHelp}
      />,
    )
  }

  // Fall through instead of showing an empty Byline. "esc to clear" was removed
  // (looked like "esc to interrupt" when idle; esc-clears-selection is standard
  // UX) leaving only ctrl+c (copyOnSelect off) and the xterm.js native-select hint.
  const copyOnSelect = getGlobalConfig().copyOnSelect ?? true
  const selectionHintHasContent = hasSelection && (!copyOnSelect || isXtermJs())

  if (isFullscreenEnvEnabled() && selectionHintHasContent) {
    // xterm.js (VS Code/Cursor/Windsurf) force-selection modifier is
    // platform-specific and gated on macOS (SelectionService.shouldForceSelection):
    //   macOS:     altKey && macOptionClickForcesSelection (VS Code default: false)
    //   non-macOS: shiftKey
    // On macOS, if we RECEIVED an alt+click (lastPressHadAlt), the VS Code
    // setting is off — xterm.js would have consumed the event otherwise.
    // Tell the user the exact setting to flip instead of repeating the
    // option+click hint they just tried.
    // Non-reactive getState() read is safe: lastPressHadAlt is immutable
    // while hasSelection is true (set pre-drag, cleared with selection).
    const isMac = getPlatform() === 'macos'
    const altClickFailed = isMac && (selGetState()?.lastPressHadAlt ?? false)
    if (!copyOnSelect) {
      parts.push(
        <KeyboardShortcutHint key="selection-copy" shortcut="ctrl+c" action="copy" />,
      )
    }
    if (isXtermJs()) {
      parts.push(
        altClickFailed ? (
          <HintText key="selection-native">
            set macOptionClickForcesSelection in VS Code settings
          </HintText>
        ) : (
          <KeyboardShortcutHint
            key="selection-native"
            shortcut={isMac ? 'option+click' : 'shift+click'}
            action="native select"
          />
        ),
      )
    }
  }

  if ((goalPart || tasksPart) && showHint && !hasTeams) {
    // Enter opens the selected pill's dialog; clicking the hint does the same.
    parts.push(
      goalSelected ? (
        <KeyboardShortcutHint
          key="manage-tasks"
          shortcut="Enter"
          action="view goal"
          onClick={onOpenTasksDialog}
        />
      ) : tasksSelected ? (
        <KeyboardShortcutHint
          key="manage-tasks"
          shortcut="Enter"
          action="view tasks"
          onClick={onOpenTasksDialog}
        />
      ) : (
        <KeyboardShortcutHint
          key="manage-tasks"
          shortcut="↓"
          action="manage"
          onClick={() => {
            // Select the pill; a second click opens it (matches ↓ then Enter).
            setAppState(prev =>
              prev.footerSelection === (goalSelected ? 'goal' : 'tasks')
                ? prev
                : { ...prev, footerSelection: goalSelected ? 'goal' : 'tasks' },
            )
          }}
        />
      ),
    )
  }

  // In fullscreen the bottom section is flexShrink:0 — every row here
  // is a row stolen from the ScrollBox. This component must have a STABLE
  // height so the footer never grows/shrinks and shifts scroll content.
  // Returning null when parts is empty (e.g. StatusLine on → suppressHint
  // → showHint=false → no "? for shortcuts") would let a later-added
  // part (e.g. the selection copy/native-select hints) grow the column
  // from 0→1 row. Always render 1 row in fullscreen; return a space when
  // empty so Yoga reserves the row without painting anything visible.
  if (parts.length === 0 && !goalPart && !tasksPart && !modePart) {
    return isFullscreenEnvEnabled() ? <Text> </Text> : null
  }

  // flexShrink=0 keeps mode + pill at natural width; the remaining hints
  // shrink and clip at the tail, one hint node at a time.
  return (
    <Box height={1} overflow="hidden">
      {modePart && (
        <Box flexShrink={0}>
          {modePart}
          {(goalPart || tasksPart || parts.length > 0) && <Text dimColor> · </Text>}
        </Box>
      )}
      {goalPart && (
        <Box flexShrink={0}>
          {goalPart}
          {(tasksPart || parts.length > 0) && <Text dimColor> · </Text>}
        </Box>
      )}
      {tasksPart && (
        <Box flexShrink={0}>
          {tasksPart}
          {parts.length > 0 && <Text dimColor> · </Text>}
        </Box>
      )}
      {parts.length > 0 && <HintRow parts={parts} />}
    </Box>
  )
}

function getSpinnerHintParts(
  isLoading: boolean,
  escShortcut: string,
  todosShortcut: string,
  killAgentsShortcut: string,
  hasTaskItems: boolean,
  expandedView: 'none' | 'tasks' | 'teammates',
  hasTeammates: boolean,
  hasRunningAgentTasks: boolean,
  isKillAgentsConfirmShowing: boolean,
  onClickInterrupt?: () => void,
  onClickToggleTodos?: () => void,
  onClickKillAgents?: () => void,
): React.ReactElement[] {
  let toggleAction: string
  if (hasTeammates) {
    // Cycling: none → tasks → teammates → none
    switch (expandedView) {
      case 'none':
        toggleAction = 'show tasks'
        break
      case 'tasks':
        toggleAction = 'show teammates'
        break
      case 'teammates':
        toggleAction = 'hide'
        break
    }
  } else {
    toggleAction = expandedView === 'tasks' ? 'hide tasks' : 'show tasks'
  }

  // Show the toggle hint only when there are task items to display or
  // teammates to cycle to
  const showToggleHint = hasTaskItems || hasTeammates

  return [
    ...(isLoading
      ? [
          <KeyboardShortcutHint
            key="esc"
            shortcut={escShortcut}
            action="interrupt"
            onClick={onClickInterrupt}
          />,
        ]
      : []),
    ...(!isLoading && hasRunningAgentTasks && !isKillAgentsConfirmShowing
      ? [
          <KeyboardShortcutHint
            key="kill-agents"
            shortcut={killAgentsShortcut}
            action="stop agents"
            onClick={onClickKillAgents}
          />,
        ]
      : []),
    ...(showToggleHint
      ? [
          <KeyboardShortcutHint
            key="toggle-tasks"
            shortcut={todosShortcut}
            action={toggleAction}
            onClick={onClickToggleTodos}
          />,
        ]
      : []),
  ]
}


function GoalStatusPill({
  goal,
  goalSelected,
  onClick,
}: {
  goal: NonNullable<ReturnType<typeof getGoal>>
  goalSelected: boolean
  onClick?: () => void
}): React.ReactNode {
  const [hover, setHover] = useState(false)
  const noun = goalKindLabel(goal)
  const label = goal.status === 'paused' ? `${noun} paused` : `${noun} running`
  const content = (
    <Text color="background" inverse={goalSelected || hover}>
      {label}
    </Text>
  )
  if (!onClick) return content
  return (
    <Box
      onClick={onClick}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
    >
      {content}
    </Box>
  )
}
