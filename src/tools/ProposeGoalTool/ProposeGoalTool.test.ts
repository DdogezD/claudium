import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import fs from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  getIsInteractive,
  setIsInteractive,
  setOriginalCwd,
} from '../../bootstrap/state.js'
import { getEmptyToolPermissionContext, type ToolUseContext } from '../../Tool.js'
import { clearGoal, getGoal, setGoal } from '../../services/goal/goalState.js'
import { resetSettingsCache } from '../../utils/settings/settingsCache.js'
import {
  ProposeGoalTool,
  canonicalizeGoalCondition,
  isProposeGoalEnabled,
  shouldAskForGoalProposal,
} from './ProposeGoalTool.js'

const originalInteractive = getIsInteractive()
const originalCwd = process.cwd()
const originalConfigDir = process.env.CLAUDE_CONFIG_DIR
let root: string

function writeUserSettings(settings: Record<string, unknown>): void {
  fs.writeFileSync(join(root, 'settings.json'), JSON.stringify(settings))
  resetSettingsCache()
}

function makeContext(overrides?: {
  mode?: string
  agentId?: string
}): ToolUseContext {
  const permissionContext = {
    ...getEmptyToolPermissionContext(),
    mode: overrides?.mode ?? 'default',
  }
  return {
    abortController: new AbortController(),
    options: {
      tools: [],
      commands: [],
      debug: false,
      mainLoopModel: 'main',
      verbose: false,
      thinkingConfig: { type: 'disabled' },
      mcpClients: [],
      mcpResources: {},
      isNonInteractiveSession: false,
      agentDefinitions: {},
    },
    messages: [],
    getAppState: () => ({
      toolPermissionContext: permissionContext,
      sessionHooks: new Map(),
    }),
    setAppState: () => {},
    updateFileHistoryState: () => {},
    agentId: overrides?.agentId,
  } as unknown as ToolUseContext
}

beforeEach(() => {
  root = fs.mkdtempSync(join(tmpdir(), 'claudium-propose-goal-'))
  process.env.CLAUDE_CONFIG_DIR = root
  setIsInteractive(true)
  setOriginalCwd(root)
  resetSettingsCache()
})

afterEach(() => {
  clearGoal()
  resetSettingsCache()
  setIsInteractive(originalInteractive)
  setOriginalCwd(originalCwd)
  if (originalConfigDir === undefined) delete process.env.CLAUDE_CONFIG_DIR
  else process.env.CLAUDE_CONFIG_DIR = originalConfigDir
  fs.rmSync(root, { recursive: true, force: true })
})

describe('canonicalizeGoalCondition', () => {
  test('expands tabs, strips invisible/control chars, and trims', () => {
    expect(canonicalizeGoalCondition('  all\ttests\u200B pass  ')).toBe(
      'all tests pass',
    )
    expect(canonicalizeGoalCondition('\uFEFF\u0007')).toBe('')
  })
})

describe('ProposeGoal enablement and settings', () => {
  test('enabled in interactive local sessions by default', () => {
    expect(ProposeGoalTool.isEnabled()).toBe(true)
    expect(isProposeGoalEnabled()).toBe(true)
  })

  test('disabled in non-interactive sessions', () => {
    setIsInteractive(false)
    expect(ProposeGoalTool.isEnabled()).toBe(false)
  })

  test('disabled by modelProposedGoals: disabled', () => {
    writeUserSettings({ modelProposedGoals: 'disabled' })
    expect(ProposeGoalTool.isEnabled()).toBe(false)
  })

  test('asks by default and when ask_user is true; direct when ask_user false in auto mode', () => {
    expect(shouldAskForGoalProposal(undefined)).toBe(true)
    expect(shouldAskForGoalProposal(true)).toBe(true)
    expect(shouldAskForGoalProposal(false)).toBe(false)
  })

  test('alwaysAsk forces dialog even with ask_user false', () => {
    writeUserSettings({ modelProposedGoals: 'alwaysAsk' })
    expect(shouldAskForGoalProposal(false)).toBe(true)
  })
})

describe('ProposeGoal validation and permissions', () => {
  test('rejects agent contexts', async () => {
    const result = await ProposeGoalTool.validateInput(
      { condition: 'All tests pass' },
      makeContext({ agentId: 'agent-1' as never }),
    )
    expect(result.result).toBe(false)
    expect(result.result === false && result.message).toContain('agent contexts')
  })

  test('rejects plan mode', async () => {
    const result = await ProposeGoalTool.validateInput(
      { condition: 'All tests pass' },
      makeContext({ mode: 'plan' }),
    )
    expect(result.result).toBe(false)
    expect(result.result === false && result.message).toContain('Plan mode')
  })

  test('rejects disabled setting and empty/invisible conditions', async () => {
    writeUserSettings({ modelProposedGoals: 'disabled' })
    const disabled = await ProposeGoalTool.validateInput(
      { condition: 'All tests pass' },
      makeContext(),
    )
    expect(disabled.result).toBe(false)
    writeUserSettings({})
    const invisible = await ProposeGoalTool.validateInput(
      { condition: ' \u200B\t ' },
      makeContext(),
    )
    expect(invisible.result).toBe(false)
  })

  test('rejects clear as a proposed condition', async () => {
    const result = await ProposeGoalTool.validateInput(
      { condition: 'clear' },
      makeContext(),
    )
    expect(result.result).toBe(false)
    expect(result.result === false && result.message).toContain('/goal clear')
  })

  test('asks by default and allows directly when ask_user is false', async () => {
    const ask = await ProposeGoalTool.checkPermissions(
      { condition: 'All tests pass' },
      makeContext(),
    )
    expect(ask.behavior).toBe('ask')
    const direct = await ProposeGoalTool.checkPermissions(
      { condition: 'All tests pass', ask_user: false },
      makeContext(),
    )
    expect(direct.behavior).toBe('allow')
  })
})

describe('ProposeGoal call', () => {
  test('sets the goal and reports whether the user was asked', async () => {
    const result = await ProposeGoalTool.call(
      { condition: '  all tests pass\n', ask_user: true },
      makeContext(),
      undefined as never,
      undefined as never,
    )
    expect(result.data).toEqual({
      condition: 'all tests pass',
      askUser: true,
    })
    expect(getGoal()?.condition).toBe('all tests pass')
  })

  test('a direct proposal replaces an existing goal', async () => {
    setGoal('old goal')
    await ProposeGoalTool.call(
      { condition: 'new goal', ask_user: false },
      makeContext(),
      undefined as never,
      undefined as never,
    )
    expect(getGoal()?.condition).toBe('new goal')
  })
})
