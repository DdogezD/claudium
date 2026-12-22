import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import {
  getEmptyToolPermissionContext,
  type ToolPermissionContext,
  type ToolUseContext,
} from '../../Tool.js'
import {
  resetSettingsCache,
  setCachedSettingsForSource,
} from '../../utils/settings/settingsCache.js'
import { hasPermissionsToUseTool } from '../../utils/permissions/permissions.js'
import { WebFetchTool } from './WebFetchTool.js'

const originalDisableWebFetch = process.env.CLAUDE_CODE_DISABLE_WEB_FETCH

beforeEach(() => {
  delete process.env.CLAUDE_CODE_DISABLE_WEB_FETCH
  resetSettingsCache()
})

afterEach(() => {
  resetSettingsCache()
  if (originalDisableWebFetch === undefined) {
    delete process.env.CLAUDE_CODE_DISABLE_WEB_FETCH
  } else {
    process.env.CLAUDE_CODE_DISABLE_WEB_FETCH = originalDisableWebFetch
  }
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

function makeContext(permission: ToolPermissionContext): ToolUseContext {
  return {
    abortController: new AbortController(),
    options: {
      commands: [],
      debug: false,
      mainLoopModel: 'test-model',
      verbose: false,
      thinkingConfig: { type: 'disabled' },
      mcpClients: [],
      mcpResources: {},
      isNonInteractiveSession: false,
      agentDefinitions: {},
      tools: [],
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
  } as unknown as ToolUseContext
}

function setPolicySettings(settings: Record<string, unknown>): void {
  setCachedSettingsForSource('policySettings', settings as never)
}

async function checkFetch(
  url: string,
  permission: ToolPermissionContext,
) {
  return hasPermissionsToUseTool(
    WebFetchTool,
    { url, prompt: 'Summarize' },
    makeContext(permission),
    {} as never,
    'toolu_test',
  )
}

describe('WebFetch webFetchAllowRulesSkipAsk', () => {
  test('policy flag lets a host allow rule skip a tool-wide ask rule', async () => {
    setPolicySettings({
      permissions: { webFetchAllowRulesSkipAsk: true },
    })
    const result = await checkFetch(
      'https://example.com/page',
      permissionContext({
        ask: ['WebFetch'],
        allow: ['WebFetch(domain:example.com)'],
      }),
    )
    expect(result.behavior).toBe('allow')
  })

  test('without the policy flag the tool-wide ask rule still applies', async () => {
    setPolicySettings({ permissions: {} })
    const result = await checkFetch(
      'https://example.com/page',
      permissionContext({
        ask: ['WebFetch'],
        allow: ['WebFetch(domain:example.com)'],
      }),
    )
    expect(result.behavior).toBe('ask')
  })

  test('flag in non-policy settings does not skip ask rules', async () => {
    setCachedSettingsForSource('policySettings', null)
    setCachedSettingsForSource('userSettings', {
      permissions: { webFetchAllowRulesSkipAsk: true },
    } as never)
    const result = await checkFetch(
      'https://example.com/page',
      permissionContext({
        ask: ['WebFetch'],
        allow: ['WebFetch(domain:example.com)'],
      }),
    )
    expect(result.behavior).toBe('ask')
  })

  test('policy flag lets a host allow rule skip a host ask rule', async () => {
    setPolicySettings({
      permissions: { webFetchAllowRulesSkipAsk: true },
    })
    const result = await checkFetch(
      'https://example.com/page',
      permissionContext({
        ask: ['WebFetch(domain:example.com)'],
        allow: ['WebFetch(domain:example.com)'],
      }),
    )
    expect(result.behavior).toBe('allow')
  })

  test('host ask rule still applies without the policy flag', async () => {
    setPolicySettings({ permissions: {} })
    const result = await checkFetch(
      'https://example.com/page',
      permissionContext({
        ask: ['WebFetch(domain:example.com)'],
        allow: ['WebFetch(domain:example.com)'],
      }),
    )
    expect(result.behavior).toBe('ask')
  })

  test('deny rules still win when the skip-ask policy is enabled', async () => {
    setPolicySettings({
      permissions: { webFetchAllowRulesSkipAsk: true },
    })
    const result = await checkFetch(
      'https://example.com/page',
      permissionContext({
        deny: ['WebFetch(domain:example.com)'],
        ask: ['WebFetch'],
        allow: ['WebFetch(domain:example.com)'],
      }),
    )
    expect(result.behavior).toBe('deny')
  })

  test('hosts without an allow rule still ask under the skip-ask policy', async () => {
    setPolicySettings({
      permissions: { webFetchAllowRulesSkipAsk: true },
    })
    const result = await checkFetch(
      'https://other.example/page',
      permissionContext({
        ask: ['WebFetch'],
        allow: ['WebFetch(domain:example.com)'],
      }),
    )
    expect(result.behavior).toBe('ask')
  })

  test('wildcard domain allow rule also skips the ask rule under the policy', async () => {
    setPolicySettings({
      permissions: { webFetchAllowRulesSkipAsk: true },
    })
    const result = await checkFetch(
      'https://docs.example.com/page',
      permissionContext({
        ask: ['WebFetch'],
        allow: ['WebFetch(domain:*.example.com)'],
      }),
    )
    expect(result.behavior).toBe('allow')
  })
})
