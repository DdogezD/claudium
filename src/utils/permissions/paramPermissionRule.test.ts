import { describe, expect, test } from 'bun:test'
import { z } from 'zod/v4'
import type { Tool, ToolPermissionContext, ToolUseContext } from '../../Tool.js'
import { getEmptyToolPermissionContext } from '../../Tool.js'
import {
  matchesParamRuleContent,
  parseParamRuleContent,
  permissionRuleValueFromString,
  permissionRuleValueToString,
} from './permissionRuleParser.js'
import {
  filterDeniedAgents,
  getAskRuleForTool,
  getDenyRuleForTool,
  hasPermissionsToUseTool,
  toolAlwaysAllowedRule,
} from './permissions.js'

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

function makeTool(name: string, behavior: 'allow' | 'ask' | 'passthrough' = 'passthrough') {
  const inputSchema = z.object({
    model: z.string().optional(),
    url: z.string().optional(),
  })
  return {
    name,
    inputSchema,
    requiresUserInteraction: () => false,
    async checkPermissions() {
      if (behavior === 'allow') {
        return { behavior: 'allow', updatedInput: {} }
      }
      if (behavior === 'ask') {
        return { behavior: 'ask', message: 'ask' }
      }
      return { behavior: 'passthrough', message: 'passthrough' }
    },
  } as unknown as Tool
}

function makeContext(
  permission: ToolPermissionContext,
): ToolUseContext {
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

describe('parseParamRuleContent', () => {
  test('parses parameter-style rule content', () => {
    expect(parseParamRuleContent('model:opus')).toEqual({
      param: 'model',
      value: 'opus',
    })
    expect(parseParamRuleContent('model:*')).toEqual({
      param: 'model',
      value: '*',
    })
  })

  test('does not parse shell commands with colons', () => {
    expect(parseParamRuleContent('git status')).toBeNull()
    expect(parseParamRuleContent('echo a:b')).toBeNull()
    expect(parseParamRuleContent('ls -la:foo')).toBeNull()
    expect(parseParamRuleContent('model:')).toBeNull()
  })

  test('matches parameter values against input with wildcard support', () => {
    expect(matchesParamRuleContent('model:opus', { model: 'opus' })).toBe(true)
    expect(matchesParamRuleContent('model:opus', { model: 'sonnet' })).toBe(
      false,
    )
    expect(matchesParamRuleContent('model:*', { model: 'opus' })).toBe(true)
    expect(matchesParamRuleContent('model:claude-*', { model: 'claude-opus' })).toBe(
      true,
    )
    expect(matchesParamRuleContent('model:opus', {})).toBe(false)
  })

  test('preserves rule value serialization', () => {
    const value = permissionRuleValueFromString('Agent(model:opus)')
    expect(value).toEqual({ toolName: 'Agent', ruleContent: 'model:opus' })
    expect(permissionRuleValueToString(value)).toBe('Agent(model:opus)')
  })
})

describe('parameter permission rule matching', () => {
  test('matches deny rule against tool input', () => {
    const context = permissionContext({ deny: ['Agent(model:opus)'] })
    const tool = makeTool('Agent')
    expect(getDenyRuleForTool(context, tool, { model: 'opus' })).not.toBeNull()
    expect(getDenyRuleForTool(context, tool, { model: 'sonnet' })).toBeNull()
  })

  test('matches ask and allow rules against tool input', () => {
    const askContext = permissionContext({ ask: ['Agent(model:Haiku)'] })
    const allowContext = permissionContext({ allow: ['Agent(model:*)'] })
    const tool = makeTool('Agent')
    expect(
      getAskRuleForTool(askContext, tool, { model: 'Haiku' }),
    ).not.toBeNull()
    expect(
      toolAlwaysAllowedRule(allowContext, tool, { model: 'opus' }),
    ).not.toBeNull()
  })

  test('does not apply parameter syntax to shell tools', () => {
    const bashContext = permissionContext({ allow: ['Bash(ls:*)'] })
    const bashTool = makeTool('Bash')
    expect(
      toolAlwaysAllowedRule(bashContext, bashTool, { model: 'ls' }),
    ).toBeNull()
    expect(
      toolAlwaysAllowedRule(bashContext, bashTool, { command: 'ls' }),
    ).toBeNull()
  })

  test('does not treat non-parameter rule content as parameter rules', () => {
    const context = permissionContext({ allow: ['WebFetch(domain:example.com)'] })
    const tool = makeTool('WebFetch')
    // WebFetch inputs are { url, prompt }; its domain: rules are handled by
    // WebFetchTool.checkPermissions, not by generic parameter matching.
    expect(
      toolAlwaysAllowedRule(context, tool, {
        url: 'https://example.com',
        prompt: 'summarize',
      }),
    ).toBeNull()
    expect(
      toolAlwaysAllowedRule(context, tool, { url: 'https://example.com' }),
    ).toBeNull()
  })

  test('filterDeniedAgents ignores parameter-style deny rules', () => {
    const context = permissionContext({
      deny: ['Agent(model:opus)', 'Agent(Explore)'],
    })
    const filtered = filterDeniedAgents(
      [{ agentType: 'Explore' }, { agentType: 'general-purpose' }],
      context,
      'Agent',
    )
    expect(filtered).toEqual([{ agentType: 'general-purpose' }])
  })
})

describe('hasPermissionsToUseTool parameter rules', () => {
  test('deny rule takes precedence over ask and allow rules', async () => {
    const context = makeContext(
      permissionContext({
        deny: ['Agent(model:opus)'],
        ask: ['Agent(model:*)'],
        allow: ['Agent(model:*)'],
      }),
    )
    const result = await hasPermissionsToUseTool(
      makeTool('Agent'),
      { model: 'opus' },
      context,
      {} as any,
      'toolu_test',
    )
    expect(result.behavior).toBe('deny')
  })

  test('ask rule applies before allow rule', async () => {
    const context = makeContext(
      permissionContext({
        ask: ['Agent(model:Haiku)'],
        allow: ['Agent(model:*)'],
      }),
    )
    const result = await hasPermissionsToUseTool(
      makeTool('Agent'),
      { model: 'Haiku' },
      context,
      {} as any,
      'toolu_test',
    )
    expect(result.behavior).toBe('ask')
  })

  test('allow rule applies for passthrough tools', async () => {
    const context = makeContext(
      permissionContext({ allow: ['Agent(model:opus)'] }),
    )
    const result = await hasPermissionsToUseTool(
      makeTool('Agent'),
      { model: 'opus' },
      context,
      {} as any,
      'toolu_test',
    )
    expect(result.behavior).toBe('allow')
  })
})
