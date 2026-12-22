import { afterEach, expect, test } from 'bun:test'
import { buildGoalTaskItem, GOAL_TASK_ITEM_ID } from './goalTaskItem.js'
import {
  clearGoal,
  completeGoal,
  pauseGoal,
  setGoal,
} from '../../services/goal/goalState.js'

const SESSION = 'goal-task-item-test'

afterEach(() => {
  clearGoal(SESSION)
  clearGoal()
})

test('buildGoalTaskItem returns null when no goal exists', () => {
  expect(buildGoalTaskItem(undefined)).toBeNull()
})

test('buildGoalTaskItem exposes active and paused goals with a stable id', () => {
  const active = setGoal('All tests pass', { sessionId: SESSION })
  const item = buildGoalTaskItem(active)
  expect(item).not.toBeNull()
  expect(item?.id).toBe(GOAL_TASK_ITEM_ID)
  expect(item?.type).toBe('goal')
  expect(item?.label).toBe('All tests pass')
  expect(item?.status).toBe('active')

  const paused = pauseGoal(SESSION, 'Stopped by user')
  const pausedItem = buildGoalTaskItem(paused)
  expect(pausedItem?.status).toBe('paused')
})

test('buildGoalTaskItem hides completed goals', () => {
  setGoal('All tests pass', { sessionId: SESSION })
  const completed = completeGoal(SESSION, 'done')
  expect(buildGoalTaskItem(completed)).toBeNull()
})

test('buildGoalTaskItem labels plan goals as plan with their title', () => {
  const plan = setGoal('Implement the approved plan: Ship it', {
    sessionId: SESSION,
    kind: 'plan',
    title: 'Ship it',
  })
  const item = buildGoalTaskItem(plan)
  expect(item?.kind).toBe('plan')
  expect(item?.label).toBe('Ship it')
})
