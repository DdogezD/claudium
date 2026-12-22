import { afterEach, describe, expect, mock, test } from 'bun:test'
import { findCommand } from '../../commands.js'
import {
  clearGoal,
  completeGoal,
  getGoal,
  setGoal,
} from '../../services/goal/goalState.js'
import goal from './index.js'
import { call } from './goal.js'

const SESSION_A = 'goal-test-session-a'

afterEach(() => {
  clearGoal(SESSION_A)
  clearGoal()
  mock.restore()
})

function callGoal(args: string) {
  return call(args, {} as any)
}

function textOf(result: Awaited<ReturnType<typeof callGoal>>): string {
  expect(result.type === 'text' || result.type === 'query').toBe(true)
  return result.type === 'text' || result.type === 'query' ? result.value : ''
}

describe('/goal command metadata', () => {
  test('is registered as a local command usable in non-interactive mode', () => {
    expect(goal.name).toBe('goal')
    expect(goal.type).toBe('local')
    if (goal.type === 'local') {
      expect(goal.supportsNonInteractive).toBe(true)
    }
    expect(goal.argumentHint).toBe('["clear" | "resume" | <condition>]')
    expect(goal.description).toBe(
      'Set a completion condition and keep working across turns until it is met',
    )
    expect(findCommand('goal', [goal])).toBe(goal)
  })
})

describe('/goal command behavior', () => {
  test('reports usage when no goal is set', async () => {
    expect(textOf(await callGoal(''))).toBe(
      'No goal set. Usage: /goal [clear | resume | <condition>]',
    )
  })

  test('sets a goal and reports it', async () => {
    const output = textOf(await callGoal('All tests pass'))
    expect(output).toBe('Goal set: All tests pass')
    const state = getGoal()
    expect(state?.condition).toBe('All tests pass')
    expect(state?.status).toBe('active')
    expect(state?.checks).toBe(0)
    expect(state?.continuations).toBe(0)
    expect(state?.maxChecks).toBe(20)
  })

  test('setting a goal returns a query result with a kickoff prompt', async () => {
    const result = await callGoal('All tests pass')
    expect(result.type).toBe('query')
    if (result.type === 'query') {
      expect(result.value).toBe('Goal set: All tests pass')
      expect(result.prompt).toContain('All tests pass')
      expect(result.prompt).toContain('Stop hook')
      expect(result.prompt).toContain('do not pause to ask the user')
    }
  })

  test('trims surrounding whitespace from the condition', async () => {
    const output = textOf(await callGoal('   ship the feature  '))
    expect(output).toBe('Goal set: ship the feature')
    expect(getGoal()?.condition).toBe('ship the feature')
  })

  test('rejects a blank condition without setting a goal', async () => {
    const output = textOf(await callGoal('   '))
    expect(output).toContain('Goal not set')
    expect(output).toContain('condition cannot be empty')
    expect(getGoal()).toBeUndefined()
  })

  test('replaces an existing goal and resets counters', () => {
    setGoal('first condition')
    getGoal('x')
    const sessionGoal = setGoal('second condition')
    expect(sessionGoal.condition).toBe('second condition')
    expect(sessionGoal.checks).toBe(0)
    expect(sessionGoal.continuations).toBe(0)
  })

  test('clears an existing goal', async () => {
    await callGoal('finish task')
    const output = textOf(await callGoal('clear'))
    expect(output).toBe('Goal cleared.')
    expect(getGoal()).toBeUndefined()
  })

  test('clear is case-insensitive', async () => {
    await callGoal('finish task')
    expect(textOf(await callGoal('CLEAR'))).toBe('Goal cleared.')
    expect(getGoal()).toBeUndefined()
  })

  test('reports when clear is called with no goal', async () => {
    expect(textOf(await callGoal('clear'))).toBe('No goal set.')
  })

  test('resumes a paused goal without resetting its identity', async () => {
    await callGoal('All tests pass')
    const { pauseGoal } = await import('../../services/goal/goalState.js')
    pauseGoal(undefined, 'Stopped')
    const result = await callGoal('resume')
    expect(result.type).toBe('query')
    if (result.type === 'query') {
      expect(result.value).toBe('Goal resumed: All tests pass')
      expect(result.prompt).toContain('All tests pass')
    }
    const state = getGoal()
    expect(state?.status).toBe('active')
    expect(state?.checks).toBe(0)
    expect(state?.condition).toBe('All tests pass')
  })

  test('resume reports when the goal is not paused', async () => {
    await callGoal('All tests pass')
    expect(textOf(await callGoal('resume'))).toBe(
      'Goal is not paused (active).',
    )
  })

  test('resume reports when no goal is set', async () => {
    expect(textOf(await callGoal('resume'))).toContain('No goal set')
  })

  test('shows status info when called without arguments', async () => {
    await callGoal('All tests pass')
    const output = textOf(await callGoal(''))
    expect(output).toContain('Goal: All tests pass')
    expect(output).toContain('Status: active')
    expect(output).toContain('Checks: 0/20')
  })

  test('does not show a completed goal as clearable status only', async () => {
    await callGoal('All tests pass')
    completeGoal(undefined, 'done')
    const output = textOf(await callGoal(''))
    expect(output).toContain('Status: completed (done)')
  })

  test('replacing a goal resets counters through the command', async () => {
    await callGoal('first')
    setGoal('first')
    await callGoal('second')
    const state = getGoal()
    expect(state?.condition).toBe('second')
    expect(state?.checks).toBe(0)
  })
})
