/**
 * In-memory goal state for the current session.
 *
 * Goals are deliberately scoped by session id: a goal set in one session must
 * not leak into `/clear`, a new session, a forked session, or a subagent.
 * State lives only for the lifetime of the process.
 */
import {
  getSessionId,
  getTotalInputTokens,
  getTotalOutputTokens,
  onSessionSwitch,
} from '../../bootstrap/state.js'
import { createSignal } from '../../utils/signal.js'
import { saveGoalState } from '../../utils/sessionStorage.js'

export type GoalStatus = 'active' | 'completed' | 'paused'

/** Where a session goal came from; drives its UI label (Goal vs Plan). */
export type GoalKind = 'goal' | 'plan'

export type GoalState = {
  condition: string
  status: GoalStatus
  /** Defaults to 'goal'; plan approvals create a 'plan' goal. */
  kind: GoalKind
  /** Short display text for plan goals (title / summary). Falls back to condition. */
  title?: string
  checks: number
  continuations: number
  maxChecks: number
  createdAt: number
  updatedAt: number
  reason?: string
  /** Reason from the most recent completion check (met or not met). */
  lastReason?: string
  /** Token counter baseline captured when the goal was set. */
  tokensAtStart: number
}

export const DEFAULT_GOAL_MAX_CHECKS = 20

const goals = new Map<string, GoalState>()

// Goal state is read by UI components via useSyncExternalStore; emit after
// every mutation so the footer panel updates immediately.
const goalChanged = createSignal()
export const subscribeGoalChanges = goalChanged.subscribe

// Session switches replace the active conversation. Drop all in-memory goals
// so resuming another session cannot revive stale continuation state.
onSessionSwitch(() => {
  goals.clear()
  goalChanged.emit()
})

function totalTokensSoFar(): number {
  try {
    return getTotalInputTokens() + getTotalOutputTokens()
  } catch {
    return 0
  }
}

export function getGoal(sessionId: string = getSessionId()): GoalState | undefined {
  return goals.get(sessionId)
}

export function getActiveGoal(
  sessionId: string = getSessionId(),
): GoalState | undefined {
  const goal = goals.get(sessionId)
  return goal?.status === 'active' ? goal : undefined
}

export function goalKindLabel(goal: { kind?: GoalKind }): 'goal' | 'plan' {
  return goal.kind === 'plan' ? 'plan' : 'goal'
}

/** Display text for a goal row / list item. Plan goals show their title. */
export function getGoalDisplayText(goal: GoalState): string {
  return goal.title ?? goal.condition
}

export function setGoal(
  condition: string,
  options?: {
    maxChecks?: number
    sessionId?: string
    kind?: GoalKind
    title?: string
  },
): GoalState {
  const trimmed = condition.trim()
  if (!trimmed) {
    throw new Error('Goal condition cannot be empty')
  }
  const now = Date.now()
  const goal: GoalState = {
    condition: trimmed,
    status: 'active',
    kind: options?.kind ?? 'goal',
    ...(options?.title ? { title: options.title } : {}),
    checks: 0,
    continuations: 0,
    maxChecks: options?.maxChecks ?? DEFAULT_GOAL_MAX_CHECKS,
    createdAt: now,
    updatedAt: now,
    tokensAtStart: totalTokensSoFar(),
  }
  const sessionId = options?.sessionId ?? getSessionId()
  goals.set(sessionId, goal)
  saveGoalState(goal, sessionId)
  goalChanged.emit()
  return goal
}

export function clearGoal(
  sessionId: string = getSessionId(),
): boolean {
  const deleted = goals.delete(sessionId)
  if (deleted) {
    saveGoalState(null, sessionId)
    goalChanged.emit()
  }
  return deleted
}

export function recordGoalCheck(
  sessionId: string = getSessionId(),
  reason?: string,
): GoalState | undefined {
  const goal = goals.get(sessionId)
  if (!goal) return undefined
  const next: GoalState = {
    ...goal,
    checks: goal.checks + 1,
    ...(reason !== undefined ? { lastReason: reason } : {}),
    updatedAt: Date.now(),
  }
  goals.set(sessionId, next)
  saveGoalState(next, sessionId)
  goalChanged.emit()
  return next
}

export function recordGoalContinuation(
  sessionId: string = getSessionId(),
): GoalState | undefined {
  const goal = goals.get(sessionId)
  if (!goal) return undefined
  const next: GoalState = {
    ...goal,
    continuations: goal.continuations + 1,
    updatedAt: Date.now(),
  }
  goals.set(sessionId, next)
  saveGoalState(next, sessionId)
  goalChanged.emit()
  return next
}

export function setGoalLastReason(
  sessionId: string = getSessionId(),
  reason?: string,
): GoalState | undefined {
  const goal = goals.get(sessionId)
  if (!goal || reason === undefined) return undefined
  const next: GoalState = {
    ...goal,
    lastReason: reason,
    updatedAt: Date.now(),
  }
  goals.set(sessionId, next)
  saveGoalState(next, sessionId)
  goalChanged.emit()
  return next
}

export function completeGoal(
  sessionId: string = getSessionId(),
  reason?: string,
): GoalState | undefined {
  const goal = goals.get(sessionId)
  if (!goal) return undefined
  const next: GoalState = {
    ...goal,
    status: 'completed',
    reason,
    updatedAt: Date.now(),
  }
  goals.set(sessionId, next)
  saveGoalState(next, sessionId)
  goalChanged.emit()
  return next
}

export function pauseGoal(
  sessionId: string = getSessionId(),
  reason?: string,
): GoalState | undefined {
  const goal = goals.get(sessionId)
  if (!goal || goal.status !== 'active') return undefined
  const next: GoalState = {
    ...goal,
    status: 'paused',
    reason,
    updatedAt: Date.now(),
  }
  goals.set(sessionId, next)
  saveGoalState(next, sessionId)
  goalChanged.emit()
  return next
}

/**
 * Resume a paused goal: back to active with a fresh check budget so it
 * cannot immediately re-pause on the next stop hook. Keeps the original
 * condition, kind, title and creation time.
 */
export function resumeGoal(
  sessionId: string = getSessionId(),
): GoalState | undefined {
  const goal = goals.get(sessionId)
  if (!goal || goal.status !== 'paused') return undefined
  const next: GoalState = {
    ...goal,
    status: 'active',
    checks: 0,
    reason: undefined,
    updatedAt: Date.now(),
  }
  goals.set(sessionId, next)
  saveGoalState(next, sessionId)
  goalChanged.emit()
  return next
}

/**
 * Restore a persisted goal into the current process. Completed goals are not
 * revived. A goal that was still active when the previous session ended is
 * restored as paused — the resumed session is not driving it, so it must not
 * claim to be running — and the paused status is written back so the
 * transcript matches what the user sees.
 */
export function hydrateGoal(
  sessionId: string = getSessionId(),
  goal: GoalState | null | undefined,
): void {
  if (!goal || goal.status === 'completed') return
  const hydrated: GoalState =
    goal.status === 'active'
      ? {
          ...goal,
          status: 'paused',
          reason: 'restored from a previous session',
          updatedAt: Date.now(),
        }
      : goal
  goals.set(sessionId, hydrated)
  if (hydrated !== goal) {
    saveGoalState(hydrated, sessionId)
  }
  goalChanged.emit()
}
