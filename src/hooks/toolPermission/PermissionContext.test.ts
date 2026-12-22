import { afterEach, describe, expect, test } from 'bun:test'
import { z } from 'zod/v4'
import {
  clearRegisteredHooks,
  getIsInteractive,
  registerHookCallbacks,
  setIsInteractive,
} from '../../bootstrap/state.js'
import {
  getEmptyToolPermissionContext,
  type ToolPermissionContext,
  type ToolUseContext,
} from '../../Tool.js'
import type { PermissionUpdate } from '../../utils/permissions/PermissionUpdateSchema.js'
import {
  captureHooksConfigSnapshot,
  resetHooksConfigSnapshot,
} from '../../utils/hooks/hooksConfigSnapshot.js'
import {
  resetSettingsCache,
  setCachedSettingsForSource,
} from '../../utils/settings/settingsCache.js'
import { PermissionsSchema, SettingsSchema } from '../../utils/settings/types.js'
import { powershellToolCheckPermission } from '../../tools/PowerShellTool/powershellPermissions.js'
import {
  createPermissionContext,
  filterDisallowedPermissionUpdates,
  isBypassPermissionsModeDisabledByPolicy,
} from './PermissionContext.js'

const originalInteractive = getIsInteractive()
const parentMessage = {
  uuid: '00000000-0000-0000-0000-000000000000',
  message: { id: 'msg_test' },
} as any

afterEach(() => {
  clearRegisteredHooks()
  resetHooksConfigSnapshot()
  resetSettingsCache()
  setIsInteractive(originalInteractive)
})

function permissionContext(rules: {
  deny?: string[]
  ask?: string[]
  allow?: string[]
}): ToolPermissionContext {
  return {
    ...getEmptyToolPermissionContext(),
    alwaysAllowRules: rules.allow ? { userSettings: rules.allow } : {},
    alwaysDenyRules: rules.deny ? { userSettings: rules.deny } : {},
    alwaysAskRules: rules.ask ? { userSettings: rules.ask } : {},
  } as ToolPermissionContext
}

function makeTool(name = 'PowerShell') {
  const inputSchema = z.object({ command: z.string() })
  return {
    name,
    inputSchema,
    requiresUserInteraction: () => false,
    async checkPermissions(
      parsed: { command: string },
      context: ToolUseContext,
    ) {
      return powershellToolCheckPermission(
        parsed,
        context.getAppState().toolPermissionContext,
      )
    },
  } as any
}

function makeToolUseContext(
  permission: ToolPermissionContext,
  extra: Partial<ToolUseContext> = {},
): ToolUseContext {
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
    getAppState: () => ({
      toolPermissionContext: permission,
      sessionHooks: new Map(),
    }),
    setAppState: () => {},
    updateFileHistoryState: () => {},
    updateAttributionState: () => {},
    toolDecisions: new Map(),
    ...extra,
  } as unknown as ToolUseContext
}

function registerPermissionRequestHook(
  callback: (...args: any[]) => any,
): void {
  resetHooksConfigSnapshot()
  clearRegisteredHooks()
  registerHookCallbacks({
    PermissionRequest: [
      {
        matcher: 'PowerShell',
        hooks: [{ type: 'callback', callback }],
      },
    ],
  })
  captureHooksConfigSnapshot()
}

function allowHook(updatedInput?: Record<string, unknown>) {
  return (async () => ({
    hookSpecificOutput: {
      hookEventName: 'PermissionRequest',
      decision: {
        behavior: 'allow',
        ...(updatedInput ? { updatedInput } : {}),
      },
    },
  })) as any
}

function makePermissionContext(
  input: Record<string, unknown>,
  permission: ToolPermissionContext,
  extraContext: Partial<ToolUseContext> = {},
) {
  let appliedContext: ToolPermissionContext | undefined
  const ctx = createPermissionContext(
    makeTool(),
    input,
    makeToolUseContext(permission, extraContext),
    parentMessage,
    'toolu_test',
    context => {
      appliedContext = context
    },
  )
  return {
    ctx,
    getAppliedContext: () => appliedContext,
  }
}

describe('PermissionRequest hook updatedInput re-check', () => {
  test('hook allow updatedInput matching a deny rule is denied', async () => {
    setIsInteractive(false)
    registerPermissionRequestHook(
      allowHook({ command: 'DenyMe' }),
    )
    const { ctx } = makePermissionContext(
      { command: 'Safe' },
      permissionContext({ deny: ['PowerShell(DenyMe)'] }),
    )

    const result = await ctx.runHooks('default', [])

    expect(result?.behavior).toBe('deny')
    expect(result?.decisionReason?.type).toBe('rule')
  })

  test('hook allow updatedInput matching an ask rule falls through to ask', async () => {
    setIsInteractive(false)
    registerPermissionRequestHook(
      allowHook({ command: 'AskMe' }),
    )
    const { ctx } = makePermissionContext(
      { command: 'Safe' },
      permissionContext({ ask: ['PowerShell(AskMe)'] }),
    )

    const result = await ctx.runHooks('default', [])

    expect(result).toBeNull()
    expect(ctx.getEffectiveInput()).toEqual({ command: 'AskMe' })
    const pendingAsk = ctx.getPendingHookAsk()
    expect(pendingAsk?.behavior).toBe('ask')
    expect(pendingAsk?.updatedInput).toEqual({ command: 'AskMe' })
    expect(pendingAsk?.decisionReason?.type).toBe('rule')
    expect(ctx.isClassifierSuppressed()).toBe(true)
  })

  test('hook allow updatedInput with no blocking rule is allowed', async () => {
    setIsInteractive(false)
    registerPermissionRequestHook(
      allowHook({ command: 'Allowed' }),
    )
    const { ctx } = makePermissionContext(
      { command: 'Safe' },
      permissionContext({}),
    )

    const result = await ctx.runHooks('default', [])

    expect(result?.behavior).toBe('allow')
    if (result?.behavior === 'allow') {
      expect(result.updatedInput).toEqual({ command: 'Allowed' })
      expect(result.decisionReason).toEqual({
        type: 'hook',
        hookName: 'PermissionRequest',
      })
    }
  })
})

describe('disableBypassPermissionsMode policy', () => {
  test('permissions schema accepts the disableBypassPermissionsMode field', () => {
    const parsed = PermissionsSchema().safeParse({
      disableBypassPermissionsMode: true,
    })
    expect(parsed.success).toBe(true)
    if (parsed.success) {
      expect(parsed.data.disableBypassPermissionsMode).toBe(true)
    }

    const settings = SettingsSchema().safeParse({
      permissions: { disableBypassPermissionsMode: true },
    })
    expect(settings.success).toBe(true)

    expect(
      PermissionsSchema().safeParse({ disableBypassPermissionsMode: 'yes' })
        .success,
    ).toBe(false)
  })

  test('reads the flag from policy settings and defaults false', () => {
    resetSettingsCache()
    setCachedSettingsForSource('policySettings', {
      permissions: { disableBypassPermissionsMode: true },
    })
    expect(isBypassPermissionsModeDisabledByPolicy()).toBe(true)

    setCachedSettingsForSource('policySettings', {
      permissions: { disableBypassPermissionsMode: false },
    })
    expect(isBypassPermissionsModeDisabledByPolicy()).toBe(false)

    setCachedSettingsForSource('policySettings', null)
    expect(isBypassPermissionsModeDisabledByPolicy()).toBe(false)
  })

  test('filters setMode bypassPermissions updates when disabled', () => {
    const updates: PermissionUpdate[] = [
      {
        type: 'setMode',
        mode: 'bypassPermissions',
        destination: 'session',
      },
      { type: 'setMode', mode: 'acceptEdits', destination: 'session' },
    ]

    expect(filterDisallowedPermissionUpdates(updates, true)).toEqual([
      { type: 'setMode', mode: 'acceptEdits', destination: 'session' },
    ])
    expect(filterDisallowedPermissionUpdates(updates, false)).toEqual(updates)
  })

  test('persistPermissions ignores bypassPermissions updates when policy disables it', async () => {
    resetSettingsCache()
    setCachedSettingsForSource('policySettings', {
      permissions: { disableBypassPermissionsMode: true },
    })
    const { ctx, getAppliedContext } = makePermissionContext(
      { command: 'Get-ChildItem' },
      permissionContext({}),
    )

    const persisted = await ctx.persistPermissions([
      {
        type: 'setMode',
        mode: 'bypassPermissions',
        destination: 'session',
      },
    ])

    expect(persisted).toBe(false)
    expect(getAppliedContext()).toBeUndefined()
  })

  test('persistPermissions applies bypassPermissions updates when policy allows it', async () => {
    resetSettingsCache()
    setCachedSettingsForSource('policySettings', null)
    const { ctx, getAppliedContext } = makePermissionContext(
      { command: 'Get-ChildItem' },
      permissionContext({}),
    )

    await ctx.persistPermissions([
      {
        type: 'setMode',
        mode: 'bypassPermissions',
        destination: 'session',
      },
    ])

    expect(getAppliedContext()?.mode).toBe('bypassPermissions')
  })
})
