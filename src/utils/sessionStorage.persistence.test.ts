import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { randomUUID } from 'crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import {
  getPlanSlugCache,
  getSessionId,
  getSessionProjectDir,
  isSessionPersistenceDisabled,
  regenerateSessionId,
  setOriginalCwd,
  setSessionPersistenceDisabled,
  switchSession,
} from '../bootstrap/state.js'
import type { SessionId } from '../types/ids.js'
import type { Message } from '../types/message.js'
import { clearGoal, setGoal } from '../services/goal/goalState.js'
import { resetSettingsCache } from './settings/settingsCache.js'
import {
  adoptResumedSessionFile,
  clearSessionMessagesCache,
  clearSessionMetadata,
  flushSessionStorage,
  getLastSessionLog,
  getTranscriptPath,
  loadAllLogsFromSessionFile,
  loadFullLog,
  loadTranscriptFile,
  loadTranscriptFromFile,
  recordTranscript,
  resetProjectFlushStateForTesting,
  resetProjectForTesting,
  reAppendSessionMetadata,
  restoreSessionMetadata,
  saveCustomTitle,
  saveGoalState,
  savePermissionMode,
  savePlanSlug,
  setSessionFileForTesting,
} from './sessionStorage.js'

const originalSession = getSessionId()
const originalProjectDir = getSessionProjectDir()
const originalDisabled = isSessionPersistenceDisabled()
const originalCwd = process.cwd()
const originalConfig = process.env.CLAUDE_CONFIG_DIR
const originalHome = process.env.HOME
const originalNodeEnv = process.env.NODE_ENV
const originalTestPersistence = process.env.TEST_ENABLE_SESSION_PERSISTENCE
const originalSkipPrompt = process.env.CLAUDE_CODE_SKIP_PROMPT_HISTORY

let root: string
let cfg: string
let sessionId: SessionId
let transcript: string
let uuid: `${string}-${string}-${string}-${string}-${string}`

function makeMessage(type: 'user' | 'assistant', text: string): Message {
  return {
    type,
    uuid: randomUUID(),
    timestamp: new Date().toISOString(),
    message: {
      role: type,
      content:
        type === 'assistant'
          ? [{ type: 'text', text }]
          : text,
    },
  } as Message
}

function entries(path: string): Array<Record<string, any>> {
  if (!existsSync(path)) return []
  return readFileSync(path, 'utf8')
    .trim()
    .split('\n')
    .filter(Boolean)
    .map(line => JSON.parse(line))
}

function writeLine(path: string, value: unknown) {
  mkdirSync(join(path, '..'), { recursive: true })
  writeFileSync(path, `${JSON.stringify(value)}\n`)
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'claudium-session-metadata-'))
  cfg = join(root, 'cfg')
  const home = join(root, 'home')
  mkdirSync(cfg, { recursive: true })
  mkdirSync(home, { recursive: true })
  process.env.HOME = home
  process.env.CLAUDE_CONFIG_DIR = cfg
  process.env.TEST_ENABLE_SESSION_PERSISTENCE = '1'
  delete process.env.CLAUDE_CODE_SKIP_PROMPT_HISTORY
  delete process.env.NODE_ENV
  setOriginalCwd(root)
  switchSession(originalSession, originalProjectDir)
  setSessionPersistenceDisabled(false)
  resetSettingsCache()
  resetProjectForTesting()
  clearSessionMessagesCache()
  getPlanSlugCache().clear()
  sessionId = randomUUID() as SessionId
  uuid = randomUUID() as `${string}-${string}-${string}-${string}-${string}`
  switchSession(sessionId, join(root, 'project'))
  transcript = getTranscriptPath()
  setSessionFileForTesting(transcript)
})

afterEach(async () => {
  await flushSessionStorage()
  clearGoal()
  resetProjectFlushStateForTesting()
  resetProjectForTesting()
  clearSessionMessagesCache()
  getPlanSlugCache().clear()
  resetSettingsCache()
  switchSession(originalSession, originalProjectDir)
  setSessionPersistenceDisabled(originalDisabled)
  setOriginalCwd(originalCwd)
  process.chdir(originalCwd)
  if (originalConfig === undefined) delete process.env.CLAUDE_CONFIG_DIR
  else process.env.CLAUDE_CONFIG_DIR = originalConfig
  if (originalHome === undefined) delete process.env.HOME
  else process.env.HOME = originalHome
  if (originalNodeEnv === undefined) delete process.env.NODE_ENV
  else process.env.NODE_ENV = originalNodeEnv
  if (originalTestPersistence === undefined)
    delete process.env.TEST_ENABLE_SESSION_PERSISTENCE
  else process.env.TEST_ENABLE_SESSION_PERSISTENCE = originalTestPersistence
  if (originalSkipPrompt === undefined)
    delete process.env.CLAUDE_CODE_SKIP_PROMPT_HISTORY
  else process.env.CLAUDE_CODE_SKIP_PROMPT_HISTORY = originalSkipPrompt
  rmSync(root, { recursive: true, force: true })
})

describe('goal, permission and plan slug metadata', () => {
  test('savePermissionMode records plan and prePlanMode and clears it outside plan mode', () => {
    savePermissionMode('plan', 'acceptEdits')
    savePermissionMode('plan', 'acceptEdits')
    savePermissionMode('default')
    savePermissionMode('acceptEdits', 'plan')

    const saved = entries(transcript).filter(e => e.type === 'permission-mode')
    expect(saved).toEqual([
      {
        type: 'permission-mode',
        mode: 'plan',
        prePlanMode: 'acceptEdits',
        sessionId,
      },
      { type: 'permission-mode', mode: 'default', sessionId },
      { type: 'permission-mode', mode: 'acceptEdits', sessionId },
    ])
  })

  test('savePlanSlug ignores other sessions and deduplicates the current one', () => {
    const other = randomUUID()
    savePlanSlug('other-slug', other)
    expect(entries(transcript)).toHaveLength(0)

    getPlanSlugCache().set(sessionId, 'word-slug')
    savePlanSlug('word-slug')
    savePlanSlug('word-slug')
    expect(entries(transcript)).toEqual([
      { type: 'plan-slug', slug: 'word-slug', sessionId },
    ])
  })

  test('saveGoalState writes active and cleared goals only for the current session', () => {
    saveGoalState(
      {
        condition: 'All tests pass',
        status: 'active',
        kind: 'goal',
        checks: 0,
        continuations: 0,
        maxChecks: 20,
        createdAt: 1,
        updatedAt: 2,
        tokensAtStart: 0,
      },
      randomUUID(),
    )
    expect(entries(transcript)).toHaveLength(0)

    setGoal('All tests pass', { sessionId })
    saveGoalState(null)
    const saved = entries(transcript).filter(e => e.type === 'goal-state')
    expect(saved).toHaveLength(2)
    expect(saved[0].goal.condition).toBe('All tests pass')
    expect(saved[0].goal.status).toBe('active')
    expect(saved[1].goal).toBeNull()
  })

  test('metadata written before materialization is flushed with the first message', async () => {
    resetProjectForTesting()
    clearSessionMessagesCache()
    getPlanSlugCache().clear()
    // Recreate a cache-only project before a session file exists.
    getPlanSlugCache().set(sessionId, 'cached-slug')
    savePermissionMode('plan', 'bypassPermissions')
    savePlanSlug('cached-slug')
    saveGoalState({
      condition: 'All tests pass',
      status: 'active',
      kind: 'goal',
      checks: 0,
      continuations: 0,
      maxChecks: 20,
      createdAt: 1,
      updatedAt: 2,
      tokensAtStart: 0,
    })
    expect(existsSync(transcript)).toBe(false)

    await recordTranscript([makeMessage('user', 'hello'), makeMessage('assistant', 'hi')])
    await flushSessionStorage()

    const saved = entries(transcript)
    const permission = saved.find(e => e.type === 'permission-mode')
    expect(permission).toEqual({
      type: 'permission-mode',
      mode: 'plan',
      prePlanMode: 'bypassPermissions',
      sessionId,
    })
    expect(saved.find(e => e.type === 'plan-slug')).toEqual({
      type: 'plan-slug',
      slug: 'cached-slug',
      sessionId,
    })
    expect(saved.find(e => e.type === 'goal-state')?.goal.condition).toBe(
      'All tests pass',
    )
    expect(saved.some(e => e.uuid && e.type === 'user')).toBe(true)
  })

  test('skip guards suppress writes: test env without flag, cleanupPeriodDays=0, disabled persistence and skip history', () => {
    const initial = entries(transcript)
    savePermissionMode('plan', 'default')
    expect(entries(transcript)).toHaveLength(initial.length + 1)

    resetProjectForTesting()
    setSessionFileForTesting(transcript)
    process.env.NODE_ENV = 'test'
    delete process.env.TEST_ENABLE_SESSION_PERSISTENCE
    const beforeSkip = entries(transcript)
    savePermissionMode('acceptEdits')
    savePlanSlug('should-not-write')
    saveGoalState(null)
    expect(entries(transcript)).toEqual(beforeSkip)

    process.env.TEST_ENABLE_SESSION_PERSISTENCE = '1'
    process.env.CLAUDE_CODE_SKIP_PROMPT_HISTORY = '1'
    savePermissionMode('default')
    expect(entries(transcript)).toEqual(beforeSkip)
    delete process.env.CLAUDE_CODE_SKIP_PROMPT_HISTORY

    setSessionPersistenceDisabled(true)
    savePermissionMode('bypassPermissions')
    expect(entries(transcript)).toEqual(beforeSkip)
    setSessionPersistenceDisabled(false)

    writeFileSync(join(cfg, 'settings.json'), JSON.stringify({ cleanupPeriodDays: 0 }))
    resetSettingsCache()
    resetProjectForTesting()
    setSessionFileForTesting(transcript)
    savePermissionMode('bypassPermissions')
    expect(entries(transcript)).toEqual(beforeSkip)
  })

  test('restore, clear and re-append metadata through the transcript', () => {
    restoreSessionMetadata({
      customTitle: 'Title from resume',
      goalState: {
        condition: 'All tests pass',
        status: 'active',
        kind: 'goal',
        checks: 1,
        continuations: 0,
        maxChecks: 20,
        createdAt: 1,
        updatedAt: 2,
        tokensAtStart: 0,
      },
      permissionMode: 'plan',
      prePlanMode: 'acceptEdits',
      planSlug: 'resume-slug',
    })
    reAppendSessionMetadata()
    let saved = entries(transcript)
    expect(saved.find(e => e.type === 'goal-state')?.goal.condition).toBe(
      'All tests pass',
    )
    expect(saved.find(e => e.type === 'permission-mode')).toEqual({
      type: 'permission-mode',
      mode: 'plan',
      prePlanMode: 'acceptEdits',
      sessionId,
    })
    expect(saved.find(e => e.type === 'plan-slug')).toEqual({
      type: 'plan-slug',
      slug: 'resume-slug',
      sessionId,
    })
    expect(saved.find(e => e.type === 'custom-title')?.customTitle).toBe(
      'Title from resume',
    )
    expect(getPlanSlugCache().get(sessionId)).toBe('resume-slug')

    clearSessionMetadata()
    // clearSessionMetadata only clears the cache; no new entries should be appended.
    expect(entries(transcript)).toHaveLength(saved.length)

    // Restoring a non-plan mode with no pre-plan mode writes no prePlanMode.
    clearSessionMetadata()
    restoreSessionMetadata({ permissionMode: 'default' })
    reAppendSessionMetadata()
    saved = entries(transcript)
    expect(saved.filter(e => e.type === 'permission-mode').at(-1)).toEqual({
      type: 'permission-mode',
      mode: 'default',
      sessionId,
    })
  })

  test('adoptResumedSessionFile points at the resumed transcript and re-appends metadata', () => {
    writeLine(transcript, {
      type: 'custom-title',
      customTitle: 'Old',
      sessionId,
    })
    resetProjectForTesting()
    clearSessionMessagesCache()
    restoreSessionMetadata({
      permissionMode: 'plan',
      prePlanMode: 'default',
      planSlug: 'adopted-slug',
      goalState: {
        condition: 'All tests pass',
        status: 'paused',
        kind: 'goal',
        checks: 2,
        continuations: 1,
        maxChecks: 20,
        createdAt: 1,
        updatedAt: 2,
        tokensAtStart: 0,
      },
    })
    getPlanSlugCache().set(sessionId, 'adopted-slug')
    adoptResumedSessionFile()
    savePermissionMode('plan', 'default')
    const saved = entries(transcript)
    expect(saved.filter(e => e.type === 'goal-state').at(-1)?.goal.status).toBe(
      'paused',
    )
    expect(saved.filter(e => e.type === 'plan-slug').at(-1)?.slug).toBe(
      'adopted-slug',
    )
    expect(saved.filter(e => e.type === 'permission-mode').at(-1)).toEqual({
      type: 'permission-mode',
      mode: 'plan',
      prePlanMode: 'default',
      sessionId,
    })
    expect(saved.filter(e => e.type === 'permission-mode').length).toBe(1)
  })
})

describe('transcript metadata loaders', () => {
  async function writeValidTranscript(): Promise<string> {
    const user = makeMessage('user', 'hello')
    const assistant = makeMessage('assistant', 'hi')
    const path = transcript
    const entriesToWrite: unknown[] = [
      { parentUuid: null, isSidechain: false, ...user, sessionId: sessionId as any },
      { parentUuid: user.uuid, isSidechain: false, ...assistant, sessionId: sessionId as any },
      {
        type: 'goal-state',
        goal: {
          condition: 'All tests pass',
          status: 'active',
          kind: 'goal',
          checks: 1,
          continuations: 0,
          maxChecks: 20,
          createdAt: 1,
          updatedAt: 2,
          tokensAtStart: 0,
        },
        sessionId: sessionId as any,
      },
      {
        type: 'permission-mode',
        mode: 'plan',
        prePlanMode: 'acceptEdits',
        sessionId: sessionId as any,
      },
      { type: 'plan-slug', slug: 'loader-slug', sessionId: sessionId as any },
    ]
    mkdirSync(join(path, '..'), { recursive: true })
    writeFileSync(
      path,
      entriesToWrite.map(entry => JSON.stringify(entry)).join('\n') + '\n',
    )
    return path
  }

  test('loadTranscriptFile and loadTranscriptFromFile return goal, permission and plan metadata', async () => {
    const path = await writeValidTranscript()
    const loaded = await loadTranscriptFile(path)
    expect(loaded.goalStates.get(sessionId as any)?.condition).toBe('All tests pass')
    expect(loaded.permissionModes.get(sessionId as any)).toBe('plan')
    expect(loaded.prePlanModes.get(sessionId as any)).toBe('acceptEdits')
    expect(loaded.planSlugs.get(sessionId as any)).toBe('loader-slug')

    const fromFile = await loadTranscriptFromFile(path)
    expect(fromFile.goalState?.condition).toBe('All tests pass')
    expect(fromFile.permissionMode).toBe('plan')
    expect(fromFile.prePlanMode).toBe('acceptEdits')
    expect(fromFile.planSlug).toBe('loader-slug')
  })

  test('later permission entries replace prePlanMode and non-plan deletes it', async () => {
    const path = await writeValidTranscript()
    const extra = [
      {
        type: 'permission-mode',
        mode: 'plan',
        prePlanMode: 'bypassPermissions',
        sessionId: sessionId as any,
      },
      { type: 'permission-mode', mode: 'default', sessionId: sessionId as any },
      { type: 'plan-slug', slug: 'newer-slug', sessionId: sessionId as any },
      { type: 'goal-state', goal: null, sessionId: sessionId as any },
    ]
    writeFileSync(
      path,
      extra.map(entry => JSON.stringify(entry)).join('\n') + '\n',
      { flag: 'a' },
    )
    const loaded = await loadTranscriptFile(path)
    expect(loaded.permissionModes.get(sessionId as any)).toBe('default')
    expect(loaded.prePlanModes.has(sessionId as any)).toBe(false)
    expect(loaded.planSlugs.get(sessionId as any)).toBe('newer-slug')
    expect(loaded.goalStates.has(sessionId as any)).toBe(true)
    expect(loaded.goalStates.get(sessionId as any)).toBeNull()
  })

  test('getLastSessionLog, loadFullLog and loadAllLogsFromSessionFile preserve metadata', async () => {
    const path = await writeValidTranscript()
    resetProjectForTesting()
    const last = await getLastSessionLog(sessionId as any)
    expect(last?.goalState?.condition).toBe('All tests pass')
    expect(last?.permissionMode).toBe('plan')
    expect(last?.prePlanMode).toBe('acceptEdits')
    expect(last?.planSlug).toBe('loader-slug')

    const full = await loadFullLog({
      date: '',
      messages: [],
      fullPath: path,
      value: 0,
      created: new Date(),
      modified: new Date(),
      firstPrompt: '',
      messageCount: 0,
      isSidechain: false,
      sessionId,
    })
    expect(full.goalState?.condition).toBe('All tests pass')
    expect(full.permissionMode).toBe('plan')
    expect(full.prePlanMode).toBe('acceptEdits')
    expect(full.planSlug).toBe('loader-slug')

    const all = await loadAllLogsFromSessionFile(path)
    expect(all).toHaveLength(1)
    expect(all[0]?.goalState?.condition).toBe('All tests pass')
    expect(all[0]?.permissionMode).toBe('plan')
    expect(all[0]?.prePlanMode).toBe('acceptEdits')
    expect(all[0]?.planSlug).toBe('loader-slug')
  })
})
