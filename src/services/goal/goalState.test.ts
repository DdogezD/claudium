import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { randomUUID } from 'crypto'
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import {
  getSessionId,
  getSessionProjectDir,
  isSessionPersistenceDisabled,
  setSessionPersistenceDisabled,
  switchSession,
} from '../../bootstrap/state.js'
import type { SessionId } from '../../types/ids.js'
import {
  clearSessionMessagesCache,
  flushSessionStorage,
  resetProjectFlushStateForTesting,
  resetProjectForTesting,
  setSessionFileForTesting,
} from '../../utils/sessionStorage.js'
import {
  DEFAULT_GOAL_MAX_CHECKS,
  clearGoal,
  completeGoal,
  getActiveGoal,
  getGoal,
  getGoalDisplayText,
  goalKindLabel,
  hydrateGoal,
  pauseGoal,
  recordGoalCheck,
  recordGoalContinuation,
  resumeGoal,
  setGoal,
  setGoalLastReason,
  subscribeGoalChanges,
  type GoalState,
} from './goalState.js'

const originalSession = getSessionId()
const originalProjectDir = getSessionProjectDir()
const originalDisabled = isSessionPersistenceDisabled()
const originalConfig = process.env.CLAUDE_CONFIG_DIR
const originalHome = process.env.HOME
const originalTestPersistence = process.env.TEST_ENABLE_SESSION_PERSISTENCE

let root: string
let transcript: string
let sessionId: SessionId

function persistedEntries(): Array<Record<string, any>> {
  try {
    return readFileSync(transcript, 'utf8')
      .trim()
      .split('\n')
      .filter(Boolean)
      .map(line => JSON.parse(line))
  } catch {
    return []
  }
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'claudium-goal-state-'))
  const home = join(root, 'home')
  const cfg = join(root, 'cfg')
  mkdirSync(home, { recursive: true })
  mkdirSync(cfg, { recursive: true })
  process.env.HOME = home
  process.env.CLAUDE_CONFIG_DIR = cfg
  process.env.TEST_ENABLE_SESSION_PERSISTENCE = '1'
  sessionId = randomUUID() as SessionId
  switchSession(sessionId, root)
  setSessionPersistenceDisabled(false)
  resetProjectForTesting()
  clearSessionMessagesCache()
  transcript = join(root, `${sessionId}.jsonl`)
  setSessionFileForTesting(transcript)
})

afterEach(async () => {
  await flushSessionStorage()
  resetProjectFlushStateForTesting()
  resetProjectForTesting()
  clearSessionMessagesCache()
  switchSession(originalSession, originalProjectDir)
  setSessionPersistenceDisabled(originalDisabled)
  if (originalConfig === undefined) delete process.env.CLAUDE_CONFIG_DIR
  else process.env.CLAUDE_CONFIG_DIR = originalConfig
  if (originalHome === undefined) delete process.env.HOME
  else process.env.HOME = originalHome
  if (originalTestPersistence === undefined)
    delete process.env.TEST_ENABLE_SESSION_PERSISTENCE
  else process.env.TEST_ENABLE_SESSION_PERSISTENCE = originalTestPersistence
  rmSync(root, { recursive: true, force: true })
})

describe('goal state lifecycle', () => {
  test('setGoal trims, applies defaults and exposes display helpers', () => {
    const goal = setGoal('  All tests pass  ', {
      kind: 'plan',
      title: 'Ship it',
      maxChecks: 5,
    })
    expect(goal.condition).toBe('All tests pass')
    expect(goal.status).toBe('active')
    expect(goal.kind).toBe('plan')
    expect(goal.title).toBe('Ship it')
    expect(goal.checks).toBe(0)
    expect(goal.continuations).toBe(0)
    expect(goal.maxChecks).toBe(5)
    expect(typeof goal.tokensAtStart).toBe('number')
    expect(goal.createdAt).toBeLessThanOrEqual(goal.updatedAt)
    expect(getGoal()).toEqual(goal)
    expect(getActiveGoal()).toEqual(goal)
    expect(goalKindLabel(goal)).toBe('plan')
    expect(getGoalDisplayText(goal)).toBe('Ship it')

    const plain = setGoal('done')
    expect(plain.kind).toBe('goal')
    expect(plain.title).toBeUndefined()
    expect(plain.maxChecks).toBe(DEFAULT_GOAL_MAX_CHECKS)
    expect(goalKindLabel(plain)).toBe('goal')
    expect(getGoalDisplayText(plain)).toBe('done')
  })

  test('setGoal rejects an empty condition', () => {
    expect(() => setGoal('   ')).toThrow('Goal condition cannot be empty')
    expect(getGoal()).toBeUndefined()
  })

  test('checks, continuations and last reason update the stored goal', () => {
    setGoal('All tests pass')
    const checked = recordGoalCheck(undefined, 'still failing')
    expect(checked?.checks).toBe(1)
    expect(checked?.lastReason).toBe('still failing')
    const second = recordGoalCheck()
    expect(second?.checks).toBe(2)
    expect(second?.lastReason).toBe('still failing')
    expect(setGoalLastReason(undefined, undefined)).toBeUndefined()
    expect(setGoalLastReason(undefined, 'now green')?.lastReason).toBe(
      'now green',
    )
    expect(recordGoalContinuation()?.continuations).toBe(1)
    expect(recordGoalContinuation()?.continuations).toBe(2)
    expect(getGoal()?.continuations).toBe(2)
  })

  test('complete, pause and resume follow the status rules', () => {
    setGoal('All tests pass', { kind: 'plan', title: 'Ship it' })
    recordGoalCheck(undefined, 'not yet')
    const paused = pauseGoal(undefined, 'stopped')
    expect(paused?.status).toBe('paused')
    expect(paused?.reason).toBe('stopped')
    expect(getActiveGoal()).toBeUndefined()
    expect(pauseGoal(undefined, 'again')).toBeUndefined()
    expect(resumeGoal()).toMatchObject({
      status: 'active',
      checks: 0,
      reason: undefined,
      condition: 'All tests pass',
      kind: 'plan',
      title: 'Ship it',
      lastReason: 'not yet',
    })
    expect(resumeGoal()).toBeUndefined()
    const completed = completeGoal(undefined, 'done')
    expect(completed?.status).toBe('completed')
    expect(completed?.reason).toBe('done')
    expect(getActiveGoal()).toBeUndefined()
    expect(pauseGoal(undefined, 'no')).toBeUndefined()
    expect(resumeGoal()).toBeUndefined()
  })

  test('mutations without a goal are no-ops', () => {
    expect(recordGoalCheck()).toBeUndefined()
    expect(recordGoalContinuation()).toBeUndefined()
    expect(setGoalLastReason(undefined, 'x')).toBeUndefined()
    expect(completeGoal(undefined, 'x')).toBeUndefined()
    expect(pauseGoal(undefined, 'x')).toBeUndefined()
    expect(resumeGoal()).toBeUndefined()
    expect(clearGoal()).toBe(false)
    expect(persistedEntries()).toHaveLength(0)
  })

  test('clearGoal writes a null goal only when something was cleared', () => {
    setGoal('All tests pass')
    const before = persistedEntries().length
    expect(clearGoal()).toBe(true)
    expect(getGoal()).toBeUndefined()
    const after = persistedEntries()
    expect(after).toHaveLength(before + 1)
    expect(after.at(-1)).toEqual({
      type: 'goal-state',
      goal: null,
      sessionId,
    })
    expect(clearGoal()).toBe(false)
    expect(persistedEntries()).toHaveLength(after.length)
  })

  test('persists active, checked, paused, resumed, completed and cleared goals', () => {
    setGoal('All tests pass')
    recordGoalCheck(undefined, 'not yet')
    recordGoalContinuation()
    pauseGoal(undefined, 'stopped')
    resumeGoal()
    completeGoal(undefined, 'done')
    const entries = persistedEntries().filter(e => e.type === 'goal-state')
    expect(entries.map(e => e.goal?.status)).toEqual([
      'active',
      'active',
      'active',
      'paused',
      'active',
      'completed',
    ])
    expect(entries[0].sessionId).toBe(sessionId)
    expect(entries[1].goal.checks).toBe(1)
    expect(entries[2].goal.continuations).toBe(1)
    expect(entries[3].goal.reason).toBe('stopped')
    expect(entries[5].goal.reason).toBe('done')
  })

  test('goals for another session do not touch the current transcript', () => {
    const other = 'other-goal-session'
    const goal = setGoal('Other work', { sessionId: other })
    expect(getGoal(other)).toEqual(goal)
    expect(getGoal()).toBeUndefined()
    expect(persistedEntries()).toHaveLength(0)
  })
})

describe('hydrateGoal and subscriptions', () => {
  test('hydrateGoal restores active goals as paused for another session without writing', () => {
    const template = setGoal('Template', { sessionId: 'template-session' })
    const active: GoalState = { ...template, condition: 'active goal' }
    const paused: GoalState = { ...template, condition: 'paused goal', status: 'paused' }
    const target = 'hydrate-target'
    hydrateGoal(target, active)
    expect(getGoal(target)).toMatchObject({
      condition: 'active goal',
      status: 'paused',
      reason: 'restored from a previous session',
    })
    expect(persistedEntries()).toHaveLength(0)
    hydrateGoal(target, paused)
    expect(getGoal(target)).toMatchObject({
      condition: 'paused goal',
      status: 'paused',
    })
  })

  test('hydrateGoal persists the paused status for the current session', () => {
    const template = setGoal('Template')
    clearGoal()
    const active: GoalState = {
      ...template,
      condition: 'restored goal',
      status: 'active',
      reason: undefined,
    }
    hydrateGoal(getSessionId(), active)
    const goal = getGoal()
    expect(goal?.status).toBe('paused')
    expect(goal?.reason).toBe('restored from a previous session')
    const entries = persistedEntries().filter(e => e.type === 'goal-state')
    expect(entries.at(-1)?.goal?.status).toBe('paused')
    expect(entries.at(-1)?.goal?.condition).toBe('restored goal')
  })

  test('hydrateGoal ignores null, undefined and completed goals', () => {
    const template = setGoal('Template', { sessionId: 'template-session' })
    const target = 'hydrate-ignored'
    hydrateGoal(target, null)
    expect(getGoal(target)).toBeUndefined()
    hydrateGoal(target, undefined)
    expect(getGoal(target)).toBeUndefined()
    hydrateGoal(target, { ...template, status: 'completed' })
    expect(getGoal(target)).toBeUndefined()
    hydrateGoal(target, { ...template, condition: 'kept' })
    hydrateGoal(target, { ...template, condition: 'completed', status: 'completed' })
    expect(getGoal(target)?.condition).toBe('kept')
    expect(persistedEntries()).toHaveLength(0)
  })

  test('subscribers are notified on mutations and hydration', () => {
    let events = 0
    const unsubscribe = subscribeGoalChanges(() => {
      events++
    })
    try {
      setGoal('All tests pass')
      recordGoalCheck()
      recordGoalContinuation()
      pauseGoal(undefined, 'stop')
      resumeGoal()
      completeGoal(undefined, 'done')
      hydrateGoal('hydrate-sub', {
        ...getGoal()!,
        condition: 'hydrated',
        status: 'active',
      })
      clearGoal()
      clearGoal()
      expect(events).toBe(8)
    } finally {
      unsubscribe()
    }
  })

  test('switching sessions drops the in-memory goal', () => {
    setGoal('All tests pass')
    const next = randomUUID() as SessionId
    switchSession(next, root)
    expect(getGoal(sessionId)).toBeUndefined()
    expect(getGoal(next)).toBeUndefined()
  })
})
