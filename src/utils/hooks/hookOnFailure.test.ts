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
const originalPowerShellPath = process.env.CLAUDE_CODE_POWERSHELL_PATH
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
  if (originalPowerShellPath === undefined) {
    delete process.env.CLAUDE_CODE_POWERSHELL_PATH
  } else {
    process.env.CLAUDE_CODE_POWERSHELL_PATH = originalPowerShellPath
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
    // Force PowerShell to look unavailable regardless of what's on PATH
    // (WSL interop makes powershell.exe resolvable on this platform).
    process.env.CLAUDE_CODE_POWERSHELL_PATH = ''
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


describe('onFailure schema field', () => {
  test('accepts continue and block on command and http hooks and round-trips', () => {
    const parsed = SettingsSchema().safeParse({
      hooks: {
        PreCompact: [
          {
            hooks: [
              { type: 'command', command: 'echo ok', onFailure: 'block' },
              { type: 'command', command: 'echo ok', onFailure: 'continue' },
              { type: 'command', command: 'echo ok' },
              {
                type: 'http',
                url: 'http://127.0.0.1:1234/hook',
                onFailure: 'block',
              },
              {
                type: 'http',
                url: 'http://127.0.0.1:1234/hook',
                onFailure: 'continue',
              },
            ],
          },
        ],
      },
    })
    expect(parsed.success).toBe(true)
    if (parsed.success) {
      const hooks = (parsed.data.hooks as Record<string, any>)?.PreCompact?.[0]
        .hooks as Array<Record<string, unknown>>
      expect(hooks[0]?.onFailure).toBe('block')
      expect(hooks[1]?.onFailure).toBe('continue')
      expect('onFailure' in (hooks[2] ?? {})).toBe(false)
      expect(hooks[3]?.onFailure).toBe('block')
      expect(hooks[4]?.onFailure).toBe('continue')
    }
  })

  test('rejects unknown onFailure values', () => {
    const parsed = SettingsSchema().safeParse({
      hooks: {
        PreCompact: [
          {
            hooks: [{ type: 'command', command: 'echo ok', onFailure: 'error' }],
          },
        ],
      },
    })
    expect(parsed.success).toBe(false)
  })
})

describe('PreCompact blocking with onFailure (executeHooksOutsideREPL)', () => {
  test('failing command hook with onFailure block blocks compaction', async () => {
    configureCommandHooks({
      PreCompact: [
        {
          hooks: [
            {
              type: 'command',
              command: `node -e 'console.error("boom"); process.exit(1)'`,
              onFailure: 'block',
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
    expect(result.blockedReason).toContain('boom')
  })

  test('failing command hook without onFailure block does not block', async () => {
    configureCommandHooks({
      PreCompact: [
        {
          hooks: [
            {
              type: 'command',
              command: `node -e 'console.error("boom"); process.exit(1)'`,
            },
          ],
        },
      ],
    })

    const result = await executePreCompactHooks({
      trigger: 'manual',
      customInstructions: null,
    })

    expect(result.blocked).toBe(false)
  })
})


describe('onFailure on command hooks (executeHooks REPL path)', () => {
  async function runUserPromptHooks(): Promise<Array<Record<string, any>>> {
    const context = makeContext()
    const results: Array<Record<string, any>> = []
    for await (const result of executeUserPromptSubmitHooks(
      'hello',
      'default',
      context,
    )) {
      results.push(result as Record<string, any>)
    }
    return results
  }

  test('exit code 1 with onFailure block yields blocked', async () => {
    configureCommandHooks({
      UserPromptSubmit: [
        {
          hooks: [
            {
              type: 'command',
              command: `node -e 'console.error("failed"); process.exit(1)'`,
              onFailure: 'block',
            },
          ],
        },
      ],
    })

    const results = await runUserPromptHooks()
    expect(results.some(r => r.blocked === true)).toBe(true)
    const blocking = results.find(r => r.blockingError)
    expect(blocking?.blockingError?.blockingError).toContain('failed')
  })

  test('exit code 1 with onFailure continue does not yield blocked', async () => {
    configureCommandHooks({
      UserPromptSubmit: [
        {
          hooks: [
            {
              type: 'command',
              command: `node -e 'console.error("failed"); process.exit(1)'`,
              onFailure: 'continue',
            },
          ],
        },
      ],
    })

    const results = await runUserPromptHooks()
    expect(results.some(r => r.blocked === true)).toBe(false)
    expect(results.some(r => r.blockingError)).toBe(false)
  })

  test('exit code 1 without onFailure does not yield blocked', async () => {
    configureCommandHooks({
      UserPromptSubmit: [
        {
          hooks: [
            {
              type: 'command',
              command: `node -e 'console.error("failed"); process.exit(1)'`,
            },
          ],
        },
      ],
    })

    const results = await runUserPromptHooks()
    expect(results.some(r => r.blocked === true)).toBe(false)
  })

  test('exit code 1 with JSON stdout still blocks when onFailure is block', async () => {
    configureCommandHooks({
      UserPromptSubmit: [
        {
          hooks: [
            {
              type: 'command',
              command: `node -e 'console.log(JSON.stringify({continue:true})); console.error("json fail"); process.exit(1)'`,
              onFailure: 'block',
            },
          ],
        },
      ],
    })

    const results = await runUserPromptHooks()
    expect(results.some(r => r.blocked === true)).toBe(true)
  })

  test('timeout with onFailure block yields blocked', async () => {
    configureCommandHooks({
      UserPromptSubmit: [
        {
          hooks: [
            {
              type: 'command',
              command: `node -e 'setTimeout(()=>{}, 10000)'`,
              timeout: 0.2,
              onFailure: 'block',
            },
          ],
        },
      ],
    })

    const results = await runUserPromptHooks()
    expect(results.some(r => r.blocked === true)).toBe(true)
  }, 15000)

  test('cannot-start command with onFailure block yields blocked', async () => {
    configureCommandHooks(
      {
        UserPromptSubmit: [
          {
            hooks: [
              {
                type: 'command',
                command: 'echo hi',
                shell: 'powershell',
                onFailure: 'block',
              },
            ],
          },
        ],
      },
      true,
    )

    const results = await runUserPromptHooks()
    expect(results.some(r => r.blocked === true)).toBe(true)
  })

  test('cannot-start command without onFailure block does not block', async () => {
    configureCommandHooks(
      {
        UserPromptSubmit: [
          {
            hooks: [
              {
                type: 'command',
                command: 'echo hi',
                shell: 'powershell',
              },
            ],
          },
        ],
      },
      true,
    )

    const results = await runUserPromptHooks()
    expect(results.some(r => r.blocked === true)).toBe(false)
  })

  test('exit code 2 remains blocking regardless of onFailure', async () => {
    configureCommandHooks({
      UserPromptSubmit: [
        {
          hooks: [
            {
              type: 'command',
              command: `node -e 'console.error("exit2"); process.exit(2)'`,
              onFailure: 'continue',
            },
          ],
        },
      ],
    })

    const results = await runUserPromptHooks()
    expect(results.some(r => r.blockingError)).toBe(true)
  })

  test('exit code 0 is unaffected by onFailure block', async () => {
    configureCommandHooks({
      UserPromptSubmit: [
        {
          hooks: [
            {
              type: 'command',
              command: `node -e 'console.log("ok")'`,
              onFailure: 'block',
            },
          ],
        },
      ],
    })

    const results = await runUserPromptHooks()
    expect(results.some(r => r.blocked === true)).toBe(false)
    expect(results.some(r => r.blockingError)).toBe(false)
  })
})

describe('onFailure on command hooks (executePreCompactHooks)', () => {
  test('timeout with onFailure block blocks compaction', async () => {
    configureCommandHooks({
      PreCompact: [
        {
          hooks: [
            {
              type: 'command',
              command: `node -e 'setTimeout(()=>{}, 10000)'`,
              timeout: 0.2,
              onFailure: 'block',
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
  }, 15000)

  test('timeout without onFailure block does not block compaction', async () => {
    configureCommandHooks({
      PreCompact: [
        {
          hooks: [
            {
              type: 'command',
              command: `node -e 'setTimeout(()=>{}, 10000)'`,
              timeout: 0.2,
            },
          ],
        },
      ],
    })

    const result = await executePreCompactHooks({
      trigger: 'manual',
      customInstructions: null,
    })

    expect(result.blocked).toBe(false)
  }, 15000)

  test('cannot-start command with onFailure block blocks compaction', async () => {
    configureCommandHooks(
      {
        PreCompact: [
          {
            hooks: [
              {
                type: 'command',
                command: 'echo hi',
                shell: 'powershell',
                onFailure: 'block',
              },
            ],
          },
        ],
      },
      true,
    )

    const result = await executePreCompactHooks({
      trigger: 'manual',
      customInstructions: null,
    })

    expect(result.blocked).toBe(true)
  })
})

describe('onFailure on HTTP hooks', () => {
  test('request error with onFailure block blocks in executePreCompactHooks', async () => {
    const { spyOn } = await import('bun:test')
    const execHttpHookMod = await import('./execHttpHook.js')
    const spy = spyOn(execHttpHookMod, 'execHttpHook').mockResolvedValue({
      ok: false,
      statusCode: 500,
      body: 'server exploded',
      error: 'HTTP 500 from http://127.0.0.1:1234/hook',
    })
    configureCommandHooks({
      PreCompact: [
        {
          hooks: [
            {
              type: 'http',
              url: 'http://127.0.0.1:1234/hook',
              onFailure: 'block',
            },
          ],
        },
      ],
    })

    try {
      const result = await executePreCompactHooks({
        trigger: 'manual',
        customInstructions: null,
      })
      expect(spy).toHaveBeenCalled()
      expect(result.blocked).toBe(true)
      expect(result.blockedReason).toContain('HTTP 500')
    } finally {
      spy.mockRestore()
    }
  })

  test('request error without onFailure block does not block', async () => {
    const { spyOn } = await import('bun:test')
    const execHttpHookMod = await import('./execHttpHook.js')
    const spy = spyOn(execHttpHookMod, 'execHttpHook').mockResolvedValue({
      ok: false,
      statusCode: 500,
      body: 'server exploded',
      error: 'HTTP 500 from http://127.0.0.1:1234/hook',
    })
    configureCommandHooks({
      PreCompact: [
        {
          hooks: [
            {
              type: 'http',
              url: 'http://127.0.0.1:1234/hook',
              onFailure: 'continue',
            },
          ],
        },
      ],
    })

    try {
      const result = await executePreCompactHooks({
        trigger: 'manual',
        customInstructions: null,
      })
      expect(spy).toHaveBeenCalled()
      expect(result.blocked).toBe(false)
    } finally {
      spy.mockRestore()
    }
  })

  test('aborted HTTP hook with onFailure block blocks in executePreCompactHooks', async () => {
    const { spyOn } = await import('bun:test')
    const execHttpHookMod = await import('./execHttpHook.js')
    const spy = spyOn(execHttpHookMod, 'execHttpHook').mockResolvedValue({
      ok: false,
      body: '',
      aborted: true,
    })
    configureCommandHooks({
      PreCompact: [
        {
          hooks: [
            {
              type: 'http',
              url: 'http://127.0.0.1:1234/hook',
              onFailure: 'block',
            },
          ],
        },
      ],
    })

    try {
      const result = await executePreCompactHooks({
        trigger: 'manual',
        customInstructions: null,
      })
      expect(result.blocked).toBe(true)
      expect(result.blockedReason).toContain('Hook cancelled')
    } finally {
      spy.mockRestore()
    }
  })

  test('request error with onFailure block yields blocked in executeHooks path', async () => {
    const { spyOn } = await import('bun:test')
    const execHttpHookMod = await import('./execHttpHook.js')
    const spy = spyOn(execHttpHookMod, 'execHttpHook').mockResolvedValue({
      ok: false,
      statusCode: 500,
      body: '',
      error: 'HTTP 500 from http://127.0.0.1:1234/hook',
    })
    configureCommandHooks({
      UserPromptSubmit: [
        {
          hooks: [
            {
              type: 'http',
              url: 'http://127.0.0.1:1234/hook',
              onFailure: 'block',
            },
          ],
        },
      ],
    })

    try {
      const context = makeContext()
      const results: Array<Record<string, any>> = []
      for await (const result of executeUserPromptSubmitHooks(
        'hello',
        'default',
        context,
      )) {
        results.push(result as Record<string, any>)
      }
      expect(spy).toHaveBeenCalled()
      expect(results.some(r => r.blocked === true)).toBe(true)
      const blocking = results.find(r => r.blockingError)
      expect(blocking?.blockingError?.blockingError).toContain('HTTP 500')
    } finally {
      spy.mockRestore()
    }
  })

  test('request error without onFailure block does not yield blocked in executeHooks path', async () => {
    const { spyOn } = await import('bun:test')
    const execHttpHookMod = await import('./execHttpHook.js')
    const spy = spyOn(execHttpHookMod, 'execHttpHook').mockResolvedValue({
      ok: false,
      statusCode: 500,
      body: '',
      error: 'HTTP 500 from http://127.0.0.1:1234/hook',
    })
    configureCommandHooks({
      UserPromptSubmit: [
        {
          hooks: [
            {
              type: 'http',
              url: 'http://127.0.0.1:1234/hook',
            },
          ],
        },
      ],
    })

    try {
      const context = makeContext()
      const results: Array<Record<string, any>> = []
      for await (const result of executeUserPromptSubmitHooks(
        'hello',
        'default',
        context,
      )) {
        results.push(result as Record<string, any>)
      }
      expect(spy).toHaveBeenCalled()
      expect(results.some(r => r.blocked === true)).toBe(false)
    } finally {
      spy.mockRestore()
    }
  })

  test('aborted HTTP hook with onFailure block yields blocked in executeHooks path', async () => {
    const { spyOn } = await import('bun:test')
    const execHttpHookMod = await import('./execHttpHook.js')
    const spy = spyOn(execHttpHookMod, 'execHttpHook').mockResolvedValue({
      ok: false,
      body: '',
      aborted: true,
    })
    configureCommandHooks({
      UserPromptSubmit: [
        {
          hooks: [
            {
              type: 'http',
              url: 'http://127.0.0.1:1234/hook',
              onFailure: 'block',
            },
          ],
        },
      ],
    })

    try {
      const context = makeContext()
      const results: Array<Record<string, any>> = []
      for await (const result of executeUserPromptSubmitHooks(
        'hello',
        'default',
        context,
      )) {
        results.push(result as Record<string, any>)
      }
      expect(results.some(r => r.blocked === true)).toBe(true)
    } finally {
      spy.mockRestore()
    }
  })

  test('HTTP JSON validation failure with onFailure block blocks', async () => {
    const { spyOn } = await import('bun:test')
    const execHttpHookMod = await import('./execHttpHook.js')
    const spy = spyOn(execHttpHookMod, 'execHttpHook').mockResolvedValue({
      ok: true,
      statusCode: 200,
      body: 'not json',
    })
    configureCommandHooks({
      PreCompact: [
        {
          hooks: [
            {
              type: 'http',
              url: 'http://127.0.0.1:1234/hook',
              onFailure: 'block',
            },
          ],
        },
      ],
    })

    try {
      const result = await executePreCompactHooks({
        trigger: 'manual',
        customInstructions: null,
      })
      expect(result.blocked).toBe(true)
    } finally {
      spy.mockRestore()
    }
  })
})
