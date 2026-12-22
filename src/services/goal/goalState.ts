/**
 * In-memory goal state for the current session.
 *
 * Goals are deliberately scoped by session id: a goal set in one session must
 * not leak into `/clear`, a new session, a forked session, or a subagent.
 * State lives only for the lifetime of the process.
 */
import { getSessionId, onSessionSwitch } from '../../bootstrap/state.js'

export type GoalStatus = 'active' | 'completed' | 'paused'

export type GoalState = {
  condition: string
  status: GoalStatus
  checks: number
  continuations: number
  maxChecks: number
  createdAt: number
  updatedAt: number
  reason?: string
}

export const DEFAULT_GOAL_MAX_CHECKS = 20

const goals = new Map<string, GoalState>()

// Session switches replace the active conversation. Drop all in-memory goals
// so resuming another session cannot revive stale continuation state.
onSessionSwitch(() => {
  goals.clear()
})

export function getGoal(sessionId: string = getSessionId()): GoalState | undefined {
  return goals.get(sessionId)
}

export function getActiveGoal(
  sessionId: string = getSessionId(),
): GoalState | undefined {
  const goal = goals.get(sessionId)
  return goal?.status === 'active' ? goal : undefined
}

export function setGoal(
  condition: string,
  options?: { maxChecks?: number; sessionId?: string },
): GoalState {
  const trimmed = condition.trim()
  if (!trimmed) {
    throw new Error('Goal condition cannot be empty')
  }
  const now = Date.now()
  const goal: GoalState = {
    condition: trimmed,
    status: 'active',
    checks: 0,
    continuations: 0,
    maxChecks: options?.maxChecks ?? DEFAULT_GOAL_MAX_CHECKS,
    createdAt: now,
    updatedAt: now,
  }
  goals.set(options?.sessionId ?? getSessionId(), goal)
  return goal
}

export function clearGoal(
  sessionId: string = getSessionId(),
): boolean {
  return goals.delete(sessionId)
}

export function recordGoalCheck(
  sessionId: string = getSessionId(),
): GoalState | undefined {
  const goal = goals.get(sessionId)
  if (!goal) return undefined
  const next: GoalState = {
    ...goal,
    checks: goal.checks + 1,
    updatedAt: Date.now(),
  }
  goals.set(sessionId, next)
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
  return next
}
