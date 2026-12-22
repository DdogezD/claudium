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
import { HOOK_EVENTS } from '../../entrypoints/sdk/coreTypes.js'
import {
  captureHooksConfigSnapshot,
  resetHooksConfigSnapshot,
} from './hooksConfigSnapshot.js'
import {
  executeMessageDisplayHooks,
  hasMessageDisplayHook,
  parseMessageDisplayHookOutput,
  type MessageDisplayResult,
} from '../hooks.js'
import { resetSettingsCache } from '../settings/settingsCache.js'
import { updateSettingsForSource } from '../settings/settings.js'
import { SettingsSchema } from '../settings/types.js'

const originalInteractive = getIsInteractive()
const originalCwd = process.cwd()
const originalConfigDir = process.env.CLAUDE_CONFIG_DIR
let root: string

beforeEach(() => {
  root = fs.mkdtempSync(join(tmpdir(), 'claudium-message-display-'))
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
  setIsInteractive(originalInteractive)
  setOriginalCwd(originalCwd)
  if (originalConfigDir === undefined) {
    delete process.env.CLAUDE_CONFIG_DIR
  } else {
    process.env.CLAUDE_CONFIG_DIR = originalConfigDir
  }
  fs.rmSync(root, { recursive: true, force: true })
})

function registerMessageDisplay(
  callback: (...args: any[]) => Promise<unknown>,
  timeout?: number,
): void {
  clearRegisteredHooks()
  resetHooksConfigSnapshot()
  registerHookCallbacks({
    MessageDisplay: [
      {
        hooks: [{ type: 'callback', callback, timeout }],
      },
    ],
  } as never)
  captureHooksConfigSnapshot()
}

describe('MessageDisplay event registration', () => {
  test('is registered in runtime hook events and accepted by settings schema', () => {
    expect((HOOK_EVENTS as readonly string[]).includes('MessageDisplay')).toBe(
      true,
    )
    const parsed = SettingsSchema().safeParse({
      hooks: {
        MessageDisplay: [
          {
            hooks: [{ type: 'command', command: 'cat' }],
          },
        ],
      },
    })
    expect(parsed.success).toBe(true)
    if (parsed.success) {
      expect(
        (parsed.data.hooks as Record<string, unknown> | undefined)
          ?.MessageDisplay,
      ).toBeDefined()
    }
  })
})

describe('MessageDisplay output parsing', () => {
  test('supports displayContent, displayText and hide', () => {
    expect(
      parseMessageDisplayHookOutput({
        hookSpecificOutput: {
          hookEventName: 'MessageDisplay',
          displayContent: 'clean text',
        },
      }),
    ).toEqual({ hidden: false, text: 'clean text' })

    expect(
      parseMessageDisplayHookOutput(
        JSON.stringify({
          hookSpecificOutput: {
            hookEventName: 'MessageDisplay',
            displayText: 'alias text',
          },
        }),
      ),
    ).toEqual({ hidden: false, text: 'alias text' })

    expect(parseMessageDisplayHookOutput({ hide: true })).toEqual({
      hidden: true,
    })

    expect(
      parseMessageDisplayHookOutput({
        hookSpecificOutput: {
          hookEventName: 'MessageDisplay',
          hide: true,
        },
      }),
    ).toEqual({ hidden: true })

    // hide wins over a replacement text from the same hook
    expect(
      parseMessageDisplayHookOutput({
        hookSpecificOutput: {
          hookEventName: 'MessageDisplay',
          displayContent: 'ignored',
          hide: true,
        },
      }),
    ).toEqual({ hidden: true })
  })

  test('ignores invalid, unrelated and empty output', () => {
    expect(parseMessageDisplayHookOutput('not json')).toBeUndefined()
    expect(parseMessageDisplayHookOutput('{bad json')).toBeUndefined()
    expect(parseMessageDisplayHookOutput(null)).toBeUndefined()
    expect(parseMessageDisplayHookOutput([])).toBeUndefined()
    expect(
      parseMessageDisplayHookOutput({
        hookSpecificOutput: {
          hookEventName: 'PreToolUse',
          displayContent: 'wrong event',
        },
      }),
    ).toBeUndefined()
    expect(
      parseMessageDisplayHookOutput({ systemMessage: 'ignored' }),
    ).toBeUndefined()
  })
})

describe('executeMessageDisplayHooks', () => {
  test('returns the original quickly when no hook is configured', async () => {
    expect(hasMessageDisplayHook()).toBe(false)
    const result = await executeMessageDisplayHooks({
      delta: 'hello',
      turnId: 'turn-1',
      messageId: 'message-1',
    })
    expect(result).toEqual({ hidden: false })
  })

  test('passes message fields to hooks and replaces displayed text', async () => {
    const inputs: Array<Record<string, unknown>> = []
    registerMessageDisplay(async (input: Record<string, unknown>) => {
      inputs.push(input)
      return {
        hookSpecificOutput: {
          hookEventName: 'MessageDisplay',
          displayContent: `displayed:${String(input.delta)}`,
        },
      }
    })

    expect(hasMessageDisplayHook()).toBe(true)
    const result = await executeMessageDisplayHooks({
      delta: 'original markdown',
      turnId: 'turn-abc',
      messageId: 'message-xyz',
      index: 2,
      final: true,
    })

    expect(result).toEqual({ hidden: false, text: 'displayed:original markdown' })
    expect(inputs).toHaveLength(1)
    expect(inputs[0]).toMatchObject({
      hook_event_name: 'MessageDisplay',
      turn_id: 'turn-abc',
      message_id: 'message-xyz',
      index: 2,
      final: true,
      delta: 'original markdown',
    })
    expect(typeof inputs[0]?.session_id).toBe('string')
  })

  test('supports hide and lets hide win over other hooks in the same batch', async () => {
    registerHookCallbacks({
      MessageDisplay: [
        {
          hooks: [
            {
              type: 'callback',
              callback: async () => ({
                hookSpecificOutput: {
                  hookEventName: 'MessageDisplay',
                  displayContent: 'visible',
                },
              }),
            },
          ],
        },
        {
          hooks: [
            {
              type: 'callback',
              callback: async () => ({ hide: true }),
            },
          ],
        },
      ],
    } as never)
    captureHooksConfigSnapshot()

    const result = await executeMessageDisplayHooks({
      delta: 'secret',
      turnId: 'turn-1',
      messageId: 'message-1',
    })
    expect(result).toEqual({ hidden: true })
  })

  test('shows the original text when a hook fails or rejects', async () => {
    registerMessageDisplay(async () => {
      throw new Error('boom')
    })
    const result = await executeMessageDisplayHooks({
      delta: 'original',
      turnId: 'turn-1',
      messageId: 'message-1',
    })
    expect(result).toEqual({ hidden: false })
  })

  test('shows the original text when a hook times out', async () => {
    registerMessageDisplay(
      input =>
        new Promise(resolve => {
          // Never resolves; the combined abort signal enforces the timeout.
          void input
          void resolve
        }),
      0.05,
    )
    const result = await executeMessageDisplayHooks({
      delta: 'original',
      turnId: 'turn-1',
      messageId: 'message-1',
    })
    expect(result).toEqual({ hidden: false })
  })

  test('supports command hooks via JSON stdin/stdout', async () => {
    clearRegisteredHooks()
    resetHooksConfigSnapshot()
    const script = `node -e 'let d="";process.stdin.on("data",c=>d+=c).on("end",()=>{const i=JSON.parse(d);console.log(JSON.stringify({hookSpecificOutput:{hookEventName:"MessageDisplay",displayContent:"cmd:"+i.delta}}))})'`
    updateSettingsForSource('userSettings', {
      hooks: {
        MessageDisplay: [
          {
            hooks: [{ type: 'command', command: script, timeout: 5 }],
          },
        ],
      },
    } as never)
    resetSettingsCache()
    captureHooksConfigSnapshot()

    const result = await executeMessageDisplayHooks({
      delta: 'hello',
      turnId: 'turn-1',
      messageId: 'message-1',
    })
    expect(result).toEqual({ hidden: false, text: 'cmd:hello' })
  }, 15000)
})

export type { MessageDisplayResult }
