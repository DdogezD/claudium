import { afterEach, expect, test } from 'bun:test'
import { stringWidth } from '../ink/stringWidth.js'
import {
  formatGoalStatusDetail,
  formatGoalStatusLine,
  wrapGoalStatusDetail,
} from './GoalStatusRow.js'
import {
  clearGoal,
  recordGoalContinuation,
  setGoal,
  subscribeGoalChanges,
} from '../services/goal/goalState.js'

const SESSION = 'goal-panel-test-session'

afterEach(() => {
  clearGoal(SESSION)
  clearGoal()
})

test('formatGoalStatusDetail shows condition and elapsed seconds', () => {
  const goal = setGoal('All tests pass', { sessionId: SESSION })
  const now = goal.createdAt + 65_000
  expect(formatGoalStatusDetail(goal, now)).toBe(
    'All tests pass (1m 5s)',
  )
})

test('formatGoalStatusLine prefixes the Goal: label', () => {
  const goal = setGoal('All tests pass', { sessionId: SESSION })
  expect(formatGoalStatusLine(goal, goal.createdAt + 2_000)).toBe(
    'Goal: All tests pass (2s)',
  )
})

test('formatGoalStatusDetail does not show the turn count', () => {
  const goal = setGoal('All tests pass', { sessionId: SESSION })
  const updated = { ...goal, continuations: 3 }
  expect(formatGoalStatusDetail(updated, goal.createdAt + 5_000)).toBe(
    'All tests pass (5s)',
  )
})

test('formatGoalStatusLine uses Plan: for plan goals and their title', () => {
  const goal = setGoal('Implement the approved plan: Ship it', {
    sessionId: SESSION,
    kind: 'plan',
    title: 'Ship it',
  })
  expect(formatGoalStatusLine(goal, goal.createdAt + 2_000)).toBe(
    'Plan: Ship it (2s)',
  )
})

test('goal state notifies subscribers on every mutation', () => {
  let events = 0
  const unsubscribe = subscribeGoalChanges(() => {
    events++
  })
  try {
    setGoal('finish', { sessionId: SESSION })
    recordGoalContinuation(SESSION)
    clearGoal(SESSION)
    expect(events).toBe(3)
  } finally {
    unsubscribe()
  }
})

test('wrapGoalStatusDetail keeps short details on one line', () => {
  const goal = setGoal('All tests pass', { sessionId: SESSION })
  const lines = wrapGoalStatusDetail(goal, goal.createdAt + 2_000, 80)
  expect(lines).toEqual(['All tests pass (2s)'])
})

test('wrapGoalStatusDetail wraps long conditions across lines', () => {
  const condition =
    'The goal status row and a three-item todo list are visible in this session UI: one goal was proposed and three tasks were created.'
  const goal = setGoal(condition, { sessionId: SESSION })
  const lines = wrapGoalStatusDetail(goal, goal.createdAt + 60_000, 60)
  expect(lines.length).toBeGreaterThan(1)
  expect(lines.length).toBeLessThanOrEqual(3)
  for (const line of lines) {
    expect(stringWidth(line)).toBeLessThanOrEqual(60)
  }
  expect(lines.join(' ').replace(/\s+/g, ' ')).toContain(
    'one goal was proposed and three tasks were created.',
  )
})

test('wrapGoalStatusDetail elides past the line cap with an ellipsis', () => {
  const condition = Array.from({ length: 40 }, (_, i) => `requirement${i}`).join(
    ' ',
  )
  const goal = setGoal(condition, { sessionId: SESSION })
  const lines = wrapGoalStatusDetail(goal, goal.createdAt, 30)
  expect(lines.length).toBe(3)
  expect(lines[2]).toContain('…')
  expect(stringWidth(lines[2]!)).toBeLessThanOrEqual(30)
})
