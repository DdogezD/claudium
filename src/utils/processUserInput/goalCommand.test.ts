import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import fs from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  clearRegisteredHooks,
  getIsInteractive,
  setIsInteractive,
  setOriginalCwd,
} from '../../bootstrap/state.js'
import {
  captureHooksConfigSnapshot,
  resetHooksConfigSnapshot,
} from '../hooks/hooksConfigSnapshot.js'
import { resetSettingsCache } from '../settings/settingsCache.js'
import { getEmptyToolPermissionContext, type ToolUseContext } from '../../Tool.js'
import goalCommand from '../../commands/goal/index.js'
import { clearGoal, getGoal } from '../../services/goal/goalState.js'
import { processUserInput } from './processUserInput.js'

const originalInteractive = getIsInteractive()
const originalCwd = process.cwd()
const originalConfigDir = process.env.CLAUDE_CONFIG_DIR
let root: string

beforeEach(() => {
  root = fs.mkdtempSync(join(tmpdir(), 'claudium-goal-command-'))
  process.env.CLAUDE_CONFIG_DIR = root
  setIsInteractive(false)
  clearRegisteredHooks()
  resetHooksConfigSnapshot()
  resetSettingsCache()
  setOriginalCwd(root)
})

afterEach(() => {
  clearGoal()
  clearRegisteredHooks()
  resetHooksConfigSnapshot()
  resetSettingsCache()
  setIsInteractive(originalInteractive)
  setOriginalCwd(originalCwd)
  if (originalConfigDir === undefined) delete process.env.CLAUDE_CONFIG_DIR
  else process.env.CLAUDE_CONFIG_DIR = originalConfigDir
  fs.rmSync(root, { recursive: true, force: true })
})

function makeContext(): ToolUseContext {
  const permissionContext = getEmptyToolPermissionContext()
  return {
    abortController: new AbortController(),
    options: {
      tools: [],
      commands: [goalCommand],
      debug: false,
      mainLoopModel: 'test-model',
      verbose: false,
      thinkingConfig: { type: 'disabled' },
      mcpClients: [],
      mcpResources: {},
      isNonInteractiveSession: true,
      agentDefinitions: {},
      ideInstallationStatus: null,
      theme: 'dark',
    },
    messages: [],
    readFileState: new Map(),
    getAppState: () => ({
      toolPermissionContext: permissionContext,
      sessionHooks: new Map(),
    }),
    setAppState: () => {},
    updateFileHistoryState: () => {},
    setMessages: () => {},
    onChangeAPIKey: () => {},
  } as unknown as ToolUseContext
}

describe('/goal kickoff query', () => {
  test('setting a goal triggers a query with the kickoff prompt', async () => {
    const result = await processUserInput({
      input: '/goal All tests pass',
      mode: 'prompt',
      setToolJSX: () => {},
      context: makeContext() as never,
      skipAttachments: true,
    })
    expect(result.shouldQuery).toBe(true)
    expect(getGoal()?.condition).toBe('All tests pass')
    const kickoff = result.messages.find(
      m =>
        m.type === 'user' &&
        m.isMeta === true &&
        typeof m.message.content === 'string' &&
        m.message.content.includes('Stop hook'),
    )
    expect(kickoff).toBeDefined()
    if (
      kickoff &&
      kickoff.type === 'user' &&
      typeof kickoff.message.content === 'string'
    ) {
      expect(kickoff.message.content).toContain('All tests pass')
    }
  })

  test('clearing a goal still runs as a plain text command', async () => {
    await processUserInput({
      input: '/goal All tests pass',
      mode: 'prompt',
      setToolJSX: () => {},
      context: makeContext() as never,
      skipAttachments: true,
    })
    const cleared = await processUserInput({
      input: '/goal clear',
      mode: 'prompt',
      setToolJSX: () => {},
      context: makeContext() as never,
      skipAttachments: true,
    })
    expect(cleared.shouldQuery).toBe(false)
    expect(getGoal()).toBeUndefined()
    expect(cleared.resultText).toBe('Goal cleared.')
  })
})
