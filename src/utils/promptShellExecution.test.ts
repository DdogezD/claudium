import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import fs from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  getEmptyToolPermissionContext,
  type ToolUseContext,
} from '../Tool.js'
import { executeShellCommandsInPrompt } from './promptShellExecution.js'
import { resetSettingsCache } from './settings/settingsCache.js'

let root: string
let originalConfigDir: string | undefined

function writeUserSettings(settings: Record<string, unknown>): void {
  fs.mkdirSync(root, { recursive: true })
  fs.writeFileSync(join(root, 'settings.json'), JSON.stringify(settings))
  resetSettingsCache()
}

function makeContext(mode: 'bypassPermissions' | 'default' = 'bypassPermissions'): ToolUseContext {
  const permissionContext = {
    ...getEmptyToolPermissionContext(),
    mode,
  }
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
      isNonInteractiveSession: false,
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

beforeEach(() => {
  root = fs.mkdtempSync(join(tmpdir(), 'claudium-prompt-shell-'))
  originalConfigDir = process.env.CLAUDE_CONFIG_DIR
  process.env.CLAUDE_CONFIG_DIR = root
  resetSettingsCache()
})

afterEach(() => {
  resetSettingsCache()
  if (originalConfigDir === undefined) {
    delete process.env.CLAUDE_CONFIG_DIR
  } else {
    process.env.CLAUDE_CONFIG_DIR = originalConfigDir
  }
  fs.rmSync(root, { recursive: true, force: true })
})

describe('executeShellCommandsInPrompt', () => {
  test('returns prompt text unchanged when disableSkillShellExecution is true', async () => {
    writeUserSettings({ disableSkillShellExecution: true })
    const text = 'Inline !`printf INLINE` and block:\n```!\nprintf BLOCK\n```'
    const context = {
      getAppState: () => {
        throw new Error('permission lookup should not run when disabled')
      },
    } as unknown as ToolUseContext

    await expect(
      executeShellCommandsInPrompt(text, context, 'test-skill'),
    ).resolves.toBe(text)
  })

  test('executes embedded commands when the setting is not enabled', async () => {
    writeUserSettings({ disableSkillShellExecution: false })

    const output = await executeShellCommandsInPrompt(
      'Value: !`printf hello`',
      makeContext(),
      'test-skill',
    )

    expect(output).toBe('Value: hello')
  })
})
