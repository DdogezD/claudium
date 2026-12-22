import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test'
import {
  getEmptyToolPermissionContext,
  type ToolUseContext,
} from '../../Tool.js'
import type { ToolPermissionContext } from '../../Tool.js'
import { SandboxManager } from '../../utils/sandbox/sandbox-adapter.js'
import {
  getSessionSettingsCache,
  resetSettingsCache,
  setSessionSettingsCache,
} from '../../utils/settings/settingsCache.js'
import { SettingsSchema } from '../../utils/settings/types.js'
import { enableConfigs } from '../../utils/config.js'
import { bashToolHasPermission } from './bashPermissions.js'
import { checkPathConstraints } from './pathValidation.js'
import { checkReadOnlyConstraints } from './readOnlyValidation.js'
import {
  applySandboxOverridePermission,
  shouldUseSandbox,
} from './shouldUseSandbox.js'

function permContext(rules: {
  allow?: string[]
  deny?: string[]
  ask?: string[]
}): ToolPermissionContext {
  const base = getEmptyToolPermissionContext()
  return {
    ...base,
    alwaysAllowRules: rules.allow ? { session: rules.allow } : {},
    alwaysDenyRules: rules.deny ? { session: rules.deny } : {},
    alwaysAskRules: rules.ask ? { session: rules.ask } : {},
  } as ToolPermissionContext
}

function toolContext(permissionContext: ToolPermissionContext): ToolUseContext {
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
      toolPermissionContext: permissionContext,
      tasks: {},
      mcp: { tools: [], clients: [], resources: {} },
      sessionHooks: new Map(),
    }),
    setAppState: () => {},
    updateFileHistoryState: () => {},
    updateAttributionState: () => {},
    toolDecisions: new Map(),
  } as unknown as ToolUseContext
}

async function check(
  command: string,
  rules: { allow?: string[]; deny?: string[]; ask?: string[] } = {},
) {
  return bashToolHasPermission(
    { command },
    toolContext(permContext(rules)),
  )
}

function setSandboxSettings(settings: Record<string, unknown>): void {
  resetSettingsCache()
  setSessionSettingsCache({
    settings: SettingsSchema().parse(settings),
    errors: [],
  })
}

const originalSettings = getSessionSettingsCache()
const spies: Array<{ mockRestore: () => void }> = []

if ((globalThis as { MACRO?: unknown }).MACRO === undefined) {
  ;(globalThis as { MACRO?: unknown }).MACRO = {
    VERSION: 'test',
    BUILD_TIME: 'test',
    PACKAGE_URL: 'test',
  }
}
enableConfigs()

afterEach(() => {
  for (const spy of spies.splice(0)) spy.mockRestore()
  if (originalSettings) setSessionSettingsCache(originalSettings)
  else resetSettingsCache()
})

describe('malformed shell syntax', () => {
  const cases = [
    'ls &&',
    'ls |',
    'echo a ||',
    'echo a && && echo b',
    'ls & && echo hi',
  ]

  for (const command of cases) {
    test(`dangling operator asks: ${JSON.stringify(command)}`, async () => {
      const readOnly = checkReadOnlyConstraints({ command } as any, false)
      expect(readOnly.behavior).not.toBe('allow')
      const result = await check(command, { allow: ['Bash(ls:*)', 'Bash(echo:*)'] })
      expect(result.behavior).toBe('ask')
    })
  }

  test('valid operators still go through normal checks', async () => {
    expect((await check('ls && ls', { allow: ['Bash(ls:*)'] })).behavior).toBe(
      'allow',
    )
    expect((await check('ls | wc -l', { allow: ['Bash(ls:*)', 'Bash(wc:*)'] })).behavior).toBe(
      'allow',
    )
    // Trailing `&` is a background operator, not a dangling binary operator.
    // It falls through to the normal operator approval flow (not malformed).
    const background = await check('echo a &', { allow: ['Bash(echo:*)'] })
    expect(background.behavior).toBe('ask')
    expect(
      (background.decisionReason as { reason?: string } | undefined)?.reason,
    ).not.toContain('malformed')
  })
})

describe('env/eval/command wrapper deny rules', () => {
  const denied = [
    'env -C /tmp rm -rf /',
    'env FOO=1 rm x',
    'env -u HOME -- rm x',
    'eval "rm -rf /"',
    'command rm x',
  ]

  for (const command of denied) {
    test(`deny rule matches wrapped command: ${JSON.stringify(command)}`, async () => {
      const result = await check(command, { deny: ['Bash(rm:*)'] })
      expect(result.behavior).toBe('deny')
    })
  }

  test('allow rules do not match the inner command behind a wrapper', async () => {
    expect(
      (await check('env -C /tmp rm x', { allow: ['Bash(rm:*)'] })).behavior,
    ).not.toBe('allow')
    expect((await check('eval "rm x"', { allow: ['Bash(rm:*)'] })).behavior).not.toBe(
      'allow',
    )
  })
})

describe('special variable assignment prefixes', () => {
  const cases = [
    'RANDOM=2+2 ls',
    'OPTIND=1/0 ls',
    'BASHPID=1 ls',
    'BASH_ARGV0=id ls',
    'REPORTTIME=1 ls',
    'REPORTMEMORY=1 ls',
    'DIRSTACKSIZE=1 ls',
    'BASH_ARGC=1 ls',
    'BASH_ARGV=1 ls',
    'BASH_SUBSHELL=1 ls',
  ]

  for (const command of cases) {
    test(`does not auto-allow: ${JSON.stringify(command)}`, async () => {
      const result = await check(command, { allow: ['Bash(ls:*)'] })
      expect(result.behavior).not.toBe('allow')
    })
  }

  test('shell declaration flags do not auto-allow', async () => {
    for (const command of [
      'declare -l x=abc',
      'export -f foo',
      'readonly -f foo',
    ]) {
      expect((await check(command)).behavior).not.toBe('allow')
    }
  })
})

describe('fmt path extraction', () => {
  test('unknown/valued flags still validate the following file', async () => {
    // -w takes a number, so /etc/passwd is a file and must trigger the
    // outside-directory read check instead of being skipped as a flag value.
    const result = checkPathConstraints(
      { command: 'fmt -w /etc/passwd' } as any,
      process.cwd(),
      permContext({}),
    )
    expect(result.behavior).toBe('ask')
  })

  test('fmt with valid width on project file stays allowed', async () => {
    const result = await check('fmt -w 80 README.md', { allow: ['Bash(fmt:*)'] })
    expect(result.behavior).toBe('allow')
  })

  test('fmt reading an outside file asks', async () => {
    const result = await check('fmt /etc/passwd', { allow: ['Bash(fmt:*)'] })
    expect(result.behavior).toBe('ask')
  })
})

describe('wildcard expansion in read-only commands', () => {
  test('unquoted wildcard arguments are not auto-allowed', async () => {
    for (const command of [
      'rg foo dir/*',
      'grep -v dir/* file',
      'git grep foo dir/*',
      'cat *.ts',
    ]) {
      expect(
        checkReadOnlyConstraints({ command } as any, false).behavior,
      ).toBe('passthrough')
      const result = await check(command)
      expect(result.behavior).not.toBe('allow')
    }
  })

  test('quoted wildcard stays read-only', async () => {
    expect(
      checkReadOnlyConstraints({ command: 'rg foo "dir/*"' } as any, false)
        .behavior,
    ).toBe('allow')
    const result = await check('rg foo "dir/*"')
    expect(result.behavior).toBe('allow')
  })
})

describe('dangerous rm with redirections', () => {
  for (const command of [
    'rm -rf / > ~/x',
    'rm -rf ~ 2> *',
    'echo x > ~/y && rm -rf /',
  ]) {
    test(`still asks: ${JSON.stringify(command)}`, async () => {
      const result = await check(command)
      expect(result.behavior).toBe('ask')
    })
  }
})

describe('dangerouslyDisableSandbox', () => {
  beforeEach(() => {
    setSandboxSettings({ sandbox: { enabled: true } })
  })

  function enableSandboxPolicy(allowUnsandboxed = true) {
    spies.push(
      spyOn(SandboxManager, 'isSandboxingEnabled').mockReturnValue(true),
    )
    spies.push(
      spyOn(SandboxManager, 'areUnsandboxedCommandsAllowed').mockReturnValue(
        allowUnsandboxed,
      ),
    )
    spies.push(
      spyOn(SandboxManager, 'isAutoAllowBashIfSandboxedEnabled').mockReturnValue(
        true,
      ),
    )
  }

  test('read-only allow becomes a sandbox override prompt', async () => {
    enableSandboxPolicy()
    const result = await check('ls')
    expect(result.behavior).toBe('allow')
    expect(result.decisionReason?.type).toBe('other')

    const overridden = applySandboxOverridePermission(
      { command: 'ls', dangerouslyDisableSandbox: true },
      result,
    )
    expect(overridden.behavior).toBe('ask')
    expect(overridden.decisionReason?.type).toBe('sandboxOverride')
  })

  test('explicit rule allow is respected', async () => {
    enableSandboxPolicy()
    spies.push(
      spyOn(SandboxManager, 'isAutoAllowBashIfSandboxedEnabled').mockReturnValue(
        false,
      ),
    )
    const result = await check('ls', { allow: ['Bash(ls:*)'] })
    expect(result.decisionReason?.type).toBe('rule')
    const overridden = applySandboxOverridePermission(
      { command: 'ls', dangerouslyDisableSandbox: true },
      result,
    )
    expect(overridden.behavior).toBe('allow')
  })

  test('no escalation when override is ignored by policy', () => {
    enableSandboxPolicy(false)
    const result = applySandboxOverridePermission(
      { command: 'ls', dangerouslyDisableSandbox: true },
      { behavior: 'allow', updatedInput: { command: 'ls' } },
    )
    expect(result.behavior).toBe('allow')
    expect(shouldUseSandbox({ command: 'ls', dangerouslyDisableSandbox: true })).toBe(
      true,
    )
  })

  test('no escalation when sandboxing is off', () => {
    spies.push(
      spyOn(SandboxManager, 'isSandboxingEnabled').mockReturnValue(false),
    )
    const result = applySandboxOverridePermission(
      { command: 'ls', dangerouslyDisableSandbox: true },
      { behavior: 'allow', updatedInput: { command: 'ls' } },
    )
    expect(result.behavior).toBe('allow')
  })

  test('deny and ask decisions pass through unchanged', () => {
    enableSandboxPolicy()
    const denyResult = {
      behavior: 'deny' as const,
      message: 'no',
      decisionReason: { type: 'other' as const, reason: 'no' },
    }
    const askResult = {
      behavior: 'ask' as const,
      message: 'yes?',
      decisionReason: { type: 'other' as const, reason: 'yes?' },
    }
    expect(
      applySandboxOverridePermission(
        { command: 'ls', dangerouslyDisableSandbox: true },
        denyResult,
      ),
    ).toBe(denyResult)
    expect(
      applySandboxOverridePermission(
        { command: 'ls', dangerouslyDisableSandbox: true },
        askResult,
      ),
    ).toBe(askResult)
  })

  test('excluded command is already unsandboxed, no override prompt', () => {
    enableSandboxPolicy()
    setSandboxSettings({
      sandbox: { enabled: true, excludedCommands: ['ls:*'] },
    })
    const result = applySandboxOverridePermission(
      { command: 'ls', dangerouslyDisableSandbox: true },
      { behavior: 'allow', updatedInput: { command: 'ls' } },
    )
    expect(result.behavior).toBe('allow')
  })
})
