import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import fs from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  clearRegisteredHooks,
  getIsInteractive,
  registerHookCallbacks,
  setIsInteractive,
  setOriginalCwd,
} from '../../bootstrap/state.js'
import {
  captureHooksConfigSnapshot,
  resetHooksConfigSnapshot,
} from './hooksConfigSnapshot.js'
import {
  executePreCompactHooks,
  executeUserPromptSubmitHooks,
} from '../hooks.js'
import { resetSettingsCache } from '../settings/settingsCache.js'
import { updateSettingsForSource } from '../settings/settings.js'
import { SettingsSchema } from '../settings/types.js'
import type { ToolUseContext } from '../../Tool.js'
import { getEmptyToolPermissionContext } from '../../Tool.js'
import { resetPowerShellCache } from '../shell/powershellDetection.js'

const originalInteractive = getIsInteractive()
const originalCwd = process.cwd()
const originalConfigDir = process.env.CLAUDE_CONFIG_DIR
let root: string

beforeEach(() => {
  root = fs.mkdtempSync(join(tmpdir(), 'claudium-hooks-features-'))
  process.env.CLAUDE_CONFIG_DIR = root
  // Non-interactive mode skips the workspace trust dialog gate.
  setIsInteractive(false)
  clearRegisteredHooks()
  resetHooksConfigSnapshot()
  resetSettingsCache()
  setOriginalCwd(root)
})

afterEach(() => {
  clearRegisteredHooks()
  resetHooksConfigSnapshot()
  resetSettingsCache()
  resetPowerShellCache()
  setIsInteractive(originalInteractive)
  setOriginalCwd(originalCwd)
  if (originalConfigDir === undefined) {
    delete process.env.CLAUDE_CONFIG_DIR
  } else {
    process.env.CLAUDE_CONFIG_DIR = originalConfigDir
  }
  fs.rmSync(root, { recursive: true, force: true })
})

function registerHooks(
  event: 'PreCompact' | 'UserPromptSubmit',
  callback: (...args: any[]) => Promise<unknown>,
  timeout?: number,
): void {
  clearRegisteredHooks()
  resetHooksConfigSnapshot()
  registerHookCallbacks({
    [event]: [
      {
        hooks: [{ type: 'callback', callback, timeout }],
      },
    ],
  } as never)
  captureHooksConfigSnapshot()
}

function configureCommandHooks(
  hooks: Record<string, unknown>,
  resetPowerShell = false,
): void {
  clearRegisteredHooks()
  resetHooksConfigSnapshot()
  updateSettingsForSource('userSettings', { hooks } as never)
  resetSettingsCache()
  if (resetPowerShell) {
    resetPowerShellCache()
  }
  captureHooksConfigSnapshot()
}

function makeContext(): ToolUseContext {
  const permissionContext = getEmptyToolPermissionContext()
  return {
    abortController: new AbortController(),
    options: {
      tools: [],
      commands: [],
      debug: false,
      mainLoopModel: 'test-model',
      verbose: false,
      thinkingConfig: { type: 'disabled' },
      mcpClients: [],
      mcpResources: {},
      isNonInteractiveSession: true,
      agentDefinitions: {},
    },
    messages: [],
    readFileState: new Map(),
    getAppState: () => ({
      toolPermissionContext: permissionContext,
      sessionHooks: new Map(),
    }),
    setAppState: () => {},
    updateFileHistoryState: () => {},
  } as unknown as ToolUseContext
}


describe('PreCompact blocking (executeHooksOutsideREPL)', () => {
  test('callback with decision block and reason blocks compaction', async () => {
    registerHooks('PreCompact', async () => ({
      decision: 'block',
      reason: 'not now',
    }))

    const result = await executePreCompactHooks({
      trigger: 'manual',
      customInstructions: null,
    })

    expect(result.blocked).toBe(true)
    expect(result.blockedReason).toContain('not now')
  })

  test('callback with success output does not block', async () => {
    registerHooks('PreCompact', async () => ({
      systemMessage: 'keep going',
      hookSpecificOutput: { hookEventName: 'PreCompact' },
    }))

    const result = await executePreCompactHooks({
      trigger: 'manual',
      customInstructions: null,
    })

    expect(result.blocked).toBe(false)
    expect(result.blockedReason).toBeUndefined()
  })

  test('command exit code 2 blocks compaction', async () => {
    configureCommandHooks({
      PreCompact: [
        {
          hooks: [
            {
              type: 'command',
              command: `node -e 'console.error("blocked by exit"); process.exit(2)'`,
            },
          ],
        },
      ],
    })

    const result = await executePreCompactHooks({
      trigger: 'manual',
      customInstructions: null,
    })

    expect(result.blocked).toBe(true)
    expect(result.blockedReason).toContain('blocked by exit')
  })

  test('command JSON decision block blocks compaction', async () => {
    configureCommandHooks({
      PreCompact: [
        {
          hooks: [
            {
              type: 'command',
              command: `node -e 'console.log(JSON.stringify({decision:"block",reason:"json says no"}))'`,
            },
          ],
        },
      ],
    })

    const result = await executePreCompactHooks({
      trigger: 'manual',
      customInstructions: null,
    })

    expect(result.blocked).toBe(true)
    expect(result.blockedReason).toContain('json says no')
  })
})
