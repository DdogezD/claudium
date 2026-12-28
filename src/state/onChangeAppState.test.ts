import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { randomUUID } from 'crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import {
  getPlanSlugCache,
  getSessionId,
  getSessionProjectDir,
  isSessionPersistenceDisabled,
  setSessionPersistenceDisabled,
  switchSession,
} from '../bootstrap/state.js'
import type { SessionId } from '../types/ids.js'
import type { PermissionMode } from '../types/permissions.js'
import { getEmptyToolPermissionContext } from '../Tool.js'
import { clearGoal } from '../services/goal/goalState.js'
import { resetSettingsCache } from '../utils/settings/settingsCache.js'
import {
  clearSessionMessagesCache,
  flushSessionStorage,
  getTranscriptPath,
  resetProjectFlushStateForTesting,
  resetProjectForTesting,
  restoreSessionMetadata,
  setSessionFileForTesting,
} from '../utils/sessionStorage.js'
import {
  setPermissionModeChangedListener,
  setSessionMetadataChangedListener,
  type SessionExternalMetadata,
} from '../utils/sessionState.js'
import { getDefaultAppState, type AppState } from './AppStateStore.js'
import { externalMetadataToAppState, onChangeAppState } from './onChangeAppState.js'

const originalSession = getSessionId()
const originalProjectDir = getSessionProjectDir()
const originalDisabled = isSessionPersistenceDisabled()
const originalConfig = process.env.CLAUDE_CONFIG_DIR
const originalHome = process.env.HOME
const originalTestPersistence = process.env.TEST_ENABLE_SESSION_PERSISTENCE

let root: string
let sessionId: SessionId
let transcript: string

function entries(): Array<Record<string, any>> {
  if (!existsSync(transcript)) return []
  return readFileSync(transcript, 'utf8')
    .trim()
    .split('\n')
    .filter(Boolean)
    .map(line => JSON.parse(line))
}

function makeState(
  mode: PermissionMode,
  prePlanMode?: PermissionMode,
  overrides: Partial<AppState> = {},
): AppState {
  const base = getDefaultAppState()
  return {
    ...base,
    toolPermissionContext: {
      ...getEmptyToolPermissionContext(),
      mode,
      ...(prePlanMode ? { prePlanMode } : {}),
    },
    ...overrides,
  }
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'claudium-appstate-'))
  const cfg = join(root, 'cfg')
  const home = join(root, 'home')
  mkdirSync(cfg, { recursive: true })
  mkdirSync(home, { recursive: true })
  process.env.HOME = home
  process.env.CLAUDE_CONFIG_DIR = cfg
  process.env.TEST_ENABLE_SESSION_PERSISTENCE = '1'
  sessionId = randomUUID() as SessionId
  switchSession(sessionId, join(root, 'project'))
  setSessionPersistenceDisabled(false)
  clearGoal()
  resetSettingsCache()
  resetProjectForTesting()
  clearSessionMessagesCache()
  getPlanSlugCache().clear()
  transcript = getTranscriptPath()
  setSessionFileForTesting(transcript)
  setPermissionModeChangedListener(null)
  setSessionMetadataChangedListener(null)
})

afterEach(async () => {
  await flushSessionStorage()
  clearGoal()
  resetProjectFlushStateForTesting()
  resetProjectForTesting()
  clearSessionMessagesCache()
  getPlanSlugCache().clear()
  resetSettingsCache()
  setPermissionModeChangedListener(null)
  setSessionMetadataChangedListener(null)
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

describe('onChangeAppState permission mode persistence', () => {
  test('persists plan mode and prePlanMode, then clears it when leaving plan mode', () => {
    const defaultState = makeState('default')
    const planState = makeState('plan', 'acceptEdits')
    onChangeAppState({ oldState: defaultState, newState: planState })
    onChangeAppState({ oldState: planState, newState: defaultState })

    expect(entries().filter(e => e.type === 'permission-mode')).toEqual([
      {
        type: 'permission-mode',
        mode: 'plan',
        prePlanMode: 'acceptEdits',
        sessionId,
      },
      { type: 'permission-mode', mode: 'default', sessionId },
    ])
  })

  test('does not write when mode and prePlanMode are unchanged', () => {
    const state = makeState('plan', 'default')
    onChangeAppState({ oldState: state, newState: { ...state } })
    expect(entries().filter(e => e.type === 'permission-mode')).toHaveLength(0)
  })

  test('notifies session metadata and permission mode listeners on external mode changes', () => {
    const metadata: SessionExternalMetadata[] = []
    const modes: PermissionMode[] = []
    setSessionMetadataChangedListener(value => metadata.push(value))
    setPermissionModeChangedListener(value => modes.push(value))

    const from = makeState('default')
    const to = makeState('acceptEdits')
    onChangeAppState({ oldState: from, newState: to })

    expect(metadata).toEqual([{ permission_mode: 'acceptEdits' }])
    expect(modes).toEqual(['acceptEdits'])
    expect(entries().filter(e => e.type === 'permission-mode').at(-1)).toEqual({
      type: 'permission-mode',
      mode: 'acceptEdits',
      sessionId,
    })
  })

  test('internal-only mode changes do not notify external metadata', () => {
    const metadata: SessionExternalMetadata[] = []
    const modes: PermissionMode[] = []
    setSessionMetadataChangedListener(value => metadata.push(value))
    setPermissionModeChangedListener(value => modes.push(value))

    onChangeAppState({
      oldState: makeState('default'),
      newState: makeState('bubble' as PermissionMode),
    })
    expect(metadata).toEqual([])
    expect(modes).toEqual(['bubble'])
  })

  test('restores permission mode from external metadata and ignores invalid values', () => {
    const state = makeState('plan', 'acceptEdits')
    const restored = externalMetadataToAppState({
      permission_mode: 'bypassPermissions',
    })(state)
    expect(restored.toolPermissionContext.mode).toBe('bypassPermissions')
    expect(restored.toolPermissionContext.prePlanMode).toBe('acceptEdits')

    const invalid = externalMetadataToAppState({
      permission_mode: 'not-a-mode',
    })(state)
    expect(invalid.toolPermissionContext.mode).toBe('default')
  })

  test('restored resume metadata seeds the cache so no duplicate entry is written', () => {
    restoreSessionMetadata({ permissionMode: 'plan', prePlanMode: 'default' })
    const state = makeState('plan', 'default')
    onChangeAppState({ oldState: makeState('default'), newState: state })
    expect(entries().filter(e => e.type === 'permission-mode')).toHaveLength(0)

    const acceptState = makeState('acceptEdits')
    onChangeAppState({ oldState: state, newState: acceptState })
    expect(entries().filter(e => e.type === 'permission-mode').at(-1)).toEqual({
      type: 'permission-mode',
      mode: 'acceptEdits',
      sessionId,
    })
  })
})
