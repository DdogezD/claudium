import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import fs from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  clearRegisteredHooks,
  getIsInteractive,
  getSessionId,
  registerHookCallbacks,
  setIsInteractive,
  setOriginalCwd,
} from '../../bootstrap/state.js'
import {
  captureHooksConfigSnapshot,
  resetHooksConfigSnapshot,
} from '../hooks/hooksConfigSnapshot.js'
import { resetSettingsCache } from '../settings/settingsCache.js'
import {
  getCurrentSessionTitle,
  resetProjectForTesting,
  saveCustomTitle,
} from '../sessionStorage.js'
import type { ToolUseContext } from '../../Tool.js'
import { getEmptyToolPermissionContext } from '../../Tool.js'
import { processUserInput } from './processUserInput.js'

const originalInteractive = getIsInteractive()
const originalCwd = process.cwd()
const originalConfigDir = process.env.CLAUDE_CONFIG_DIR
let root: string

beforeEach(() => {
  root = fs.mkdtempSync(join(tmpdir(), 'claudium-prompt-session-title-'))
  process.env.CLAUDE_CONFIG_DIR = root
  // Non-interactive mode skips the workspace trust dialog gate.
  setIsInteractive(false)
  clearRegisteredHooks()
  resetHooksConfigSnapshot()
  resetSettingsCache()
  resetProjectForTesting()
  setOriginalCwd(root)
})

afterEach(() => {
  clearRegisteredHooks()
  resetHooksConfigSnapshot()
  resetSettingsCache()
  resetProjectForTesting()
  setIsInteractive(originalInteractive)
  setOriginalCwd(originalCwd)
  if (originalConfigDir === undefined) {
    delete process.env.CLAUDE_CONFIG_DIR
  } else {
    process.env.CLAUDE_CONFIG_DIR = originalConfigDir
  }
  fs.rmSync(root, { recursive: true, force: true })
})

function registerUserPromptSubmit(
  callback: (...args: any[]) => Promise<unknown>,
): void {
  clearRegisteredHooks()
  resetHooksConfigSnapshot()
  registerHookCallbacks({
    UserPromptSubmit: [
      {
        hooks: [{ type: 'callback', callback }],
      },
    ],
  } as never)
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

async function runProcessUserInput(input = 'hello'): Promise<void> {
  await processUserInput({
    input,
    mode: 'prompt',
    setToolJSX: () => {},
    context: makeContext() as never,
    skipAttachments: true,
  })
}

describe('UserPromptSubmit hook sessionTitle', () => {
  test('saves hook-provided sessionTitle for the current session', async () => {
    registerUserPromptSubmit(async () => ({
      hookSpecificOutput: {
        hookEventName: 'UserPromptSubmit',
        sessionTitle: '  Hook Named Session  ',
      },
    }))

    await runProcessUserInput()

    expect(getCurrentSessionTitle(getSessionId())).toBe('Hook Named Session')

    const entries = findTranscriptEntries(root)
    expect(
      entries.some(
        entry =>
          entry.type === 'custom-title' &&
          entry.customTitle === 'Hook Named Session' &&
          entry.sessionId === getSessionId(),
      ),
    ).toBe(true)
  })

  test('ignores empty or whitespace sessionTitle and preserves existing title', async () => {
    await saveCustomTitle(getSessionId() as never, 'Existing Title')
    registerUserPromptSubmit(async () => ({
      hookSpecificOutput: {
        hookEventName: 'UserPromptSubmit',
        sessionTitle: '   ',
      },
    }))

    await runProcessUserInput()

    expect(getCurrentSessionTitle(getSessionId())).toBe('Existing Title')
  })

  test('ignores non-string sessionTitle and preserves existing title', async () => {
    await saveCustomTitle(getSessionId() as never, 'Existing Title')
    registerUserPromptSubmit(async () => ({
      hookSpecificOutput: {
        hookEventName: 'UserPromptSubmit',
        sessionTitle: 42,
      },
    }))

    await runProcessUserInput()

    expect(getCurrentSessionTitle(getSessionId())).toBe('Existing Title')
  })

  test('works with command hooks returning JSON stdout', async () => {
    clearRegisteredHooks()
    resetHooksConfigSnapshot()
    const { updateSettingsForSource } = await import(
      '../settings/settings.js'
    )
    updateSettingsForSource('userSettings', {
      hooks: {
        UserPromptSubmit: [
          {
            hooks: [
              {
                type: 'command',
                command: `node -e 'console.log(JSON.stringify({hookSpecificOutput:{hookEventName:"UserPromptSubmit",sessionTitle:"From Command"}}))'`,
                timeout: 5,
              },
            ],
          },
        ],
      },
    } as never)
    resetSettingsCache()
    captureHooksConfigSnapshot()

    await runProcessUserInput()

    expect(getCurrentSessionTitle(getSessionId())).toBe('From Command')
  }, 15000)
})

function findTranscriptEntries(
  dir: string,
): Array<Record<string, unknown>> {
  const entries: Array<Record<string, unknown>> = []
  const walk = (current: string): void => {
    for (const dirent of fs.readdirSync(current, { withFileTypes: true })) {
      const full = join(current, dirent.name)
      if (dirent.isDirectory()) {
        walk(full)
      } else if (dirent.name.endsWith('.jsonl')) {
        const lines = fs.readFileSync(full, 'utf8').trim().split('\n')
        for (const line of lines) {
          if (!line) continue
          try {
            entries.push(JSON.parse(line))
          } catch {
            // ignore malformed lines
          }
        }
      }
    }
  }
  walk(dir)
  return entries
}
