import {
  type GoalKind,
  type GoalState,
  getGoalDisplayText,
  goalKindLabel,
} from '../../services/goal/goalState.js'

export const GOAL_TASK_ITEM_ID = '__goal__'

export type GoalTaskItem = {
  id: typeof GOAL_TASK_ITEM_ID
  type: 'goal'
  kind: GoalKind
  label: string
  status: 'active' | 'paused'
  goal: GoalState
}

/**
 * Build the /tasks list item for the session goal. Returns null when there is
 * no goal or the goal is already completed (completed goals live only in the
 * transcript).
 */
export function buildGoalTaskItem(
  goal: GoalState | undefined,
): GoalTaskItem | null {
  if (!goal || goal.status === 'completed') return null
  return {
    id: GOAL_TASK_ITEM_ID,
    type: 'goal',
    kind: goalKindLabel(goal),
    label: getGoalDisplayText(goal),
    status: goal.status,
    goal,
  }
}
