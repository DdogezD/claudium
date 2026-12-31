import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { randomUUID } from 'crypto'
import { mkdirSync, mkdtempSync, rmSync } from 'fs'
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
import { getEmptyToolPermissionContext } from '../Tool.js'
import type { SessionId } from '../types/ids.js'
import type { PermissionMode, ToolPermissionContext } from '../types/permissions.js'
import { getGoal, hydrateGoal, setGoal } from '../services/goal/goalState.js'
import { clearAllPlanSlugs } from './plans.js'
import {
  clearSessionMessagesCache,
  flushSessionStorage,
  getTranscriptPath,
  resetProjectFlushStateForTesting,
  resetProjectForTesting,
  setSessionFileForTesting,
} from './sessionStorage.js'
import {
  processResumedConversation,
  resolveRestoredPermissionContext,
  type ProcessedResume,
} from './sessionRestore.js'

const originalSession = getSessionId()
const originalProjectDir = getSessionProjectDir()
const originalDisabled = isSessionPersistenceDisabled()
const originalConfig = process.env.CLAUDE_CONFIG_DIR
const originalHome = process.env.HOME
const originalTestPersistence = process.env.TEST_ENABLE_SESSION_PERSISTENCE

let root: string
let sessionId: SessionId

function context(
  overrides: Partial<ToolPermissionContext> = {},
): ToolPermissionContext {
  return {
    ...getEmptyToolPermissionContext(),
    mode: 'default',
    ...overrides,
  } as ToolPermissionContext
}

function makeInitialState(permissionContext = context()): any {
  return {
    settings: {},
    verbose: false,
    mainLoopModel: null,
    mainLoopModelForSession: null,
    statusLineText: undefined,
    expandedView: 'none',
    isBriefOnly: false,
    selectedIPAgentIndex: -1,
    coordinatorTaskIndex: -1,
    viewSelectionMode: 'none',
    footerSelection: null,
    toolPermissionContext: permissionContext,
    agent: undefined,
    agentDefinitions: { activeAgents: [], allAgents: [] },
    tasks: {},
    agentNameRegistry: new Map(),
    fileHistory: { snapshots: [], trackedFiles: new Set(), snapshotSequence: 0 },
    attribution: {},
    mcp: {
      clients: [],
      tools: [],
      commands: [],
      resources: {},
      pluginReconnectKey: 0,
    },
    plugins: {
      enabled: [],
      disabled: [],
      commands: [],
      errors: [],
      installationStatus: { marketplaces: [], plugins: [] },
      needsRefresh: false,
    },
    todos: {},
    notifications: { current: null, queue: [] },
    elicitation: { queue: [] },
    thinkingEnabled: false,
    sessionHooks: new Map(),
    inbox: { messages: [] },
    workerSandboxPermissions: { queue: [], selectedIndex: 0 },
    pendingWorkerRequest: null,
    pendingSandboxRequest: null,
    skillImprovement: { suggestion: null },
    authVersion: 0,
    initialMessage: null,
    effortValue: undefined,
    activeOverlays: new Set<string>(),
    kairosEnabled: false,
  }
}

function makeResult(overrides: Record<string, unknown> = {}): any {
  return {
    messages: [],
    sessionId,
    ...overrides,
  }
}

function makeContext(
  initialState = makeInitialState(),
  permissionModeOverride?: boolean,
): any {
  return {
    modeApi: null,
    mainThreadAgentDefinition: undefined,
    agentDefinitions: { activeAgents: [], allAgents: [] },
    currentCwd: root,
    cliAgents: [],
    initialState,
    permissionModeOverride,
  }
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'claudium-session-restore-'))
  const home = join(root, 'home')
  const cfg = join(root, 'cfg')
  mkdirSync(home, { recursive: true })
  mkdirSync(cfg, { recursive: true })
  process.env.HOME = home
  process.env.CLAUDE_CONFIG_DIR = cfg
  process.env.TEST_ENABLE_SESSION_PERSISTENCE = '1'
  sessionId = randomUUID() as SessionId
  switchSession(sessionId, join(root, 'project'))
  setSessionPersistenceDisabled(false)
  resetProjectForTesting()
  clearSessionMessagesCache()
  clearAllPlanSlugs()
  setSessionFileForTesting(getTranscriptPath())
})

afterEach(async () => {
  await flushSessionStorage()
  resetProjectFlushStateForTesting()
  resetProjectForTesting()
  clearSessionMessagesCache()
  clearAllPlanSlugs()
  switchSession(originalSession, originalProjectDir)
  setSessionPersistenceDisabled(originalDisabled)
  if (originalConfig === undefined) delete process.env.CLAUDE_CONFIG_DIR
  else process.env.CLAUDE_CONFIG_DIR = originalConfig
  if (originalHome === undefined) delete process.env.HOME
  else process.env.HOME = originalHome
  if (originalTestPersistence === undefined)
    delete process.env.TEST_ENABLE_SESSION_PERSISTENCE
  else process.env.TEST_ENABLE_SESSION_PERSISTENCE = originalTestPersistence
  getPlanSlugCache().clear()
  rmSync(root, { recursive: true, force: true })
})

describe('resolveRestoredPermissionContext', () => {
  test('keeps the current context without a restored mode or with an override', () => {
    const current = context({ mode: 'acceptEdits' })
    expect(
      resolveRestoredPermissionContext(current, {}),
    ).toBe(current)
    expect(
      resolveRestoredPermissionContext(
        current,
        { permissionMode: 'plan', prePlanMode: 'default' },
        { permissionModeOverride: true },
      ),
    ).toBe(current)
  })

  test('restores plan mode with its pre-plan mode and bypass flag', () => {
    const current = context({ mode: 'default' })
    const restored = resolveRestoredPermissionContext(current, {
      permissionMode: 'plan',
      prePlanMode: 'bypassPermissions',
    })
    expect(restored).not.toBe(current)
    expect(restored.mode).toBe('plan')
    expect(restored.prePlanMode).toBe('bypassPermissions')
    expect(restored.bypassInPlanMode).toBe(true)

    const same = context({
      mode: 'plan',
      prePlanMode: 'bypassPermissions',
      bypassInPlanMode: true,
    })
    expect(
      resolveRestoredPermissionContext(same, {
        permissionMode: 'plan',
        prePlanMode: 'bypassPermissions',
      }),
    ).toBe(same)
  })

  test('defaults plan mode pre-plan state to default when missing or plan', () => {
    for (const prePlanMode of [undefined, 'plan'] as PermissionMode[]) {
      const restored = resolveRestoredPermissionContext(context(), {
        permissionMode: 'plan',
        prePlanMode,
      })
      expect(restored.mode).toBe('plan')
      expect(restored.prePlanMode).toBe('default')
      expect(restored.bypassInPlanMode).toBeUndefined()
    }
  })

  test('restores non-plan modes and clears stale pre-plan fields', () => {
    const current = context({
      mode: 'plan',
      prePlanMode: 'acceptEdits',
      bypassInPlanMode: true,
    })
    const restored = resolveRestoredPermissionContext(current, {
      permissionMode: 'acceptEdits',
      prePlanMode: 'default',
    })
    expect(restored.mode).toBe('acceptEdits')
    expect(restored.prePlanMode).toBeUndefined()
    expect(restored.bypassInPlanMode).toBeUndefined()

    const same = context({ mode: 'default' })
    expect(
      resolveRestoredPermissionContext(same, { permissionMode: 'default' }),
    ).toBe(same)
  })
})

describe('processResumedConversation', () => {
  test('non-fork resume restores session, permission mode and goal state', async () => {
    const resumedSession = randomUUID() as SessionId
    const initialState = makeInitialState(
      context({ mode: 'acceptEdits' }),
    )
    const result = makeResult({
      sessionId: resumedSession,
      permissionMode: 'plan',
      prePlanMode: 'bypassPermissions',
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
    })

    const processed = await processResumedConversation(
      result,
      { forkSession: false },
      makeContext(initialState),
    )

    expect(getSessionId()).toBe(resumedSession)
    // hydrateGoal stores the resumed goal under the resumed session ID and
    // pauses it: the resumed session is not driving it yet.
    expect(getGoal(resumedSession)?.condition).toBe('All tests pass')
    expect(getGoal(resumedSession)?.status).toBe('paused')
    expect(getGoal()?.condition).toBe('All tests pass')
    expect(getGoal()?.status).toBe('paused')
    expect(processed.initialState.toolPermissionContext.mode).toBe('plan')
    expect(processed.initialState.toolPermissionContext.prePlanMode).toBe(
      'bypassPermissions',
    )
    expect(processed.initialState.toolPermissionContext.bypassInPlanMode).toBe(
      true,
    )
  })

  test('CLI permission override wins over restored mode but goal still hydrates', async () => {
    const resumedSession = randomUUID() as SessionId
    const initialState = makeInitialState(context({ mode: 'default' }))
    const processed = await processResumedConversation(
      makeResult({
        sessionId: resumedSession,
        permissionMode: 'plan',
        prePlanMode: 'default',
        goalState: {
          condition: 'All tests pass',
          status: 'paused',
          kind: 'goal',
          checks: 0,
          continuations: 0,
          maxChecks: 20,
          createdAt: 1,
          updatedAt: 2,
          tokensAtStart: 0,
        },
      }),
      { forkSession: false },
      makeContext(initialState, true),
    )

    expect(processed.initialState.toolPermissionContext).toBe(
      initialState.toolPermissionContext,
    )
    expect(processed.initialState.toolPermissionContext.mode).toBe('default')
    expect(getGoal(resumedSession)?.status).toBe('paused')
  })

  test('fork resume keeps the current session, mode and no goal', async () => {
    const initialState = makeInitialState(context({ mode: 'default' }))
    const before = getSessionId()
    const processed = await processResumedConversation(
      makeResult({
        sessionId: randomUUID(),
        permissionMode: 'plan',
        prePlanMode: 'acceptEdits',
        planSlug: 'fork-slug',
        goalState: {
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
      }),
      { forkSession: true },
      makeContext(initialState),
    )

    expect(getSessionId()).toBe(before)
    expect(getGoal()).toBeUndefined()
    expect(getGoal(before)).toBeUndefined()
    expect(processed.initialState.toolPermissionContext).toBe(
      initialState.toolPermissionContext,
    )
    expect(processed.initialState.toolPermissionContext.mode).toBe('default')
  })

  test('sessionIdOverride selects the resumed id for goal hydration', async () => {
    const overrideId = randomUUID() as SessionId
    const processed = await processResumedConversation(
      makeResult({
        sessionId: overrideId,
        goalState: {
          condition: 'All tests pass',
          status: 'active',
          kind: 'plan',
          title: 'Migration plan',
          checks: 0,
          continuations: 0,
          maxChecks: 20,
          createdAt: 1,
          updatedAt: 2,
          tokensAtStart: 0,
        },
      }),
      { forkSession: false, sessionIdOverride: overrideId },
      makeContext(makeInitialState(context({ mode: 'plan' }))),
    )

    expect(getGoal(overrideId)?.kind).toBe('plan')
    expect(getGoal(overrideId)?.title).toBe('Migration plan')
    expect(processed.initialState.toolPermissionContext.mode).toBe('plan')
  })
})
