import { describe, expect, test } from 'bun:test'
import { getEmptyToolPermissionContext, type ToolUseContext } from '../../Tool.js'
import type { ToolPermissionContext } from '../../Tool.js'
import {
  transformStatement,
  type ParsedPowerShellCommand,
  type RawPipelineElement,
} from '../../utils/powershell/parser.js'
import { checkPermissionMode, isSymlinkCreatingCommand } from './modeValidation.js'
import {
  checkPathConstraints,
  isDangerousRemovalRawPath,
} from './pathValidation.js'
import {
  powershellToolCheckPermission,
  powershellToolHasPermission,
} from './powershellPermissions.js'
import { powershellCommandIsSafe } from './powershellSecurity.js'
import {
  hasSyncSecurityConcerns,
  isAllowlistedCommand,
  isReadOnlyCommand,
} from './readOnlyValidation.js'

function permContext(rules: {
  allow?: string[]
  deny?: string[]
  ask?: string[]
}): ToolPermissionContext {
  const base = getEmptyToolPermissionContext()
  return {
    ...base,
    alwaysAllowRules: rules.allow ? { userSettings: rules.allow } : {},
    alwaysDenyRules: rules.deny ? { userSettings: rules.deny } : {},
    alwaysAskRules: rules.ask ? { userSettings: rules.ask } : {},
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
      sessionHooks: new Map(),
    }),
    setAppState: () => {},
    updateFileHistoryState: () => {},
    updateAttributionState: () => {},
    toolDecisions: new Map(),
  } as unknown as ToolUseContext
}

function rawCommand(
  name: string,
  args: string[] = [],
): RawPipelineElement {
  return {
    type: 'CommandAst',
    text: [name, ...args].join(' '),
    commandElements: [
      { type: 'StringConstantExpressionAst', text: name, value: name },
      ...args.map(arg =>
        arg.startsWith('-')
          ? { type: 'CommandParameterAst', text: arg }
          : { type: 'StringConstantExpressionAst', text: arg, value: arg },
      ),
    ],
  }
}

function parsedCommands(
  commands: RawPipelineElement[],
): ParsedPowerShellCommand {
  return {
    valid: true,
    errors: [],
    statements: commands.map(command =>
      transformStatement({
        type: 'PipelineAst',
        text: command.text,
        elements: [command],
      }),
    ),
    variables: [],
    hasStopParsing: false,
    originalCommand: commands.map(c => c.text).join('; '),
  }
}

function parsedPipeline(commands: RawPipelineElement[]): ParsedPowerShellCommand {
  return {
    valid: true,
    errors: [],
    statements: [
      transformStatement({
        type: 'PipelineAst',
        text: commands.map(c => c.text).join(' | '),
        elements: commands,
      }),
    ],
    variables: [],
    hasStopParsing: false,
    originalCommand: commands.map(c => c.text).join(' | '),
  }
}

function invalidParsed(command: string): ParsedPowerShellCommand {
  return {
    valid: false,
    errors: [{ message: 'synthetic parse failure', errorId: 'Synthetic' }],
    statements: [],
    variables: [],
    hasStopParsing: false,
    originalCommand: command,
  }
}

// Pushing past MAX_COMMAND_LENGTH causes a deterministic parse failure
// (CommandTooLong) without depending on whether pwsh is installed.
const pad = 'x'.repeat(5000)

describe('powershellToolCheckPermission raw guards', () => {
  test('trailing & overrides prefix and exact allow rules', () => {
    const prefix = permContext({ allow: ['PowerShell(Get-ChildItem:*)'] })
    const prefixResult = powershellToolCheckPermission(
      { command: 'Get-ChildItem &' },
      prefix,
    )
    expect(prefixResult.behavior).toBe('ask')
    expect(prefixResult.decisionReason).toEqual({
      type: 'other',
      reason:
        'Command uses the background job operator (`&`) which spawns a child PowerShell process',
    })

    const exact = permContext({ allow: ['PowerShell(Get-ChildItem &)'] })
    const exactResult = powershellToolCheckPermission(
      { command: 'Get-ChildItem &' },
      exact,
    )
    expect(exactResult.behavior).toBe('ask')
    expect(exactResult.decisionReason?.type).toBe('other')
  })

  test('-ErrorAction Break overrides allow rules', () => {
    const prefix = permContext({ allow: ['PowerShell(Get-Item:*)'] })
    const result = powershellToolCheckPermission(
      { command: 'Get-Item x -ErrorAction Break' },
      prefix,
    )
    expect(result.behavior).toBe('ask')
    expect(result.decisionReason).toEqual({
      type: 'other',
      reason:
        'Command uses `-ErrorAction Break`, which enters the PowerShell debugger and can hang',
    })
  })

  test('deny and ask rules keep precedence over raw guards', () => {
    const denied = permContext({
      deny: ['PowerShell(Invoke-Expression:*)'],
      allow: ['PowerShell(Get-ChildItem:*)'],
    })
    expect(
      powershellToolCheckPermission(
        { command: 'Invoke-Expression evil &' },
        denied,
      ).behavior,
    ).toBe('deny')

    const asked = permContext({ ask: ['PowerShell(Get-ChildItem:*)'] })
    const askResult = powershellToolCheckPermission(
      { command: 'Get-ChildItem &' },
      asked,
    )
    expect(askResult.behavior).toBe('ask')
    expect(askResult.decisionReason?.type).toBe('rule')
  })

  test('allows exact and prefix commands without raw guard operators', () => {
    expect(
      powershellToolCheckPermission(
        { command: 'Get-ChildItem' },
        permContext({ allow: ['PowerShell(Get-ChildItem)'] }),
      ).behavior,
    ).toBe('allow')
    expect(
      powershellToolCheckPermission(
        { command: 'Get-ChildItem foo' },
        permContext({ allow: ['PowerShell(Get-ChildItem:*)'] }),
      ).behavior,
    ).toBe('allow')
  })
})

describe('powershellToolHasPermission parse-failure fallback', () => {
  test('deny rules still block compound, assignment, backtick and invocation forms', async () => {
    const denyIex = permContext({ deny: ['PowerShell(Invoke-Expression:*)'] })
    const denyWildcard = permContext({
      deny: ['PowerShell(Invoke-Expression *)'],
    })

    for (const command of [
      `Get-ChildItem; Invoke-Expression evil ${pad}`,
      `$x = iex evil ${pad}`,
      `& 'iex' evil ${pad}`,
      `<# benign #> Invoke-Expression evil ${pad}`,
    ]) {
      const result = await powershellToolHasPermission(
        { command },
        toolContext(denyIex),
      )
      expect(result.behavior).toBe('deny')
      expect(result.decisionReason?.type).toBe('rule')
    }

    const backtick = await powershellToolHasPermission(
      { command: `Invoke-Ex\`pression evil ${pad}` },
      toolContext(denyWildcard),
    )
    expect(backtick.behavior).toBe('deny')
  })

  test('compound deny beats a deferred pre-parse ask rule', async () => {
    const ctx = permContext({
      ask: ['PowerShell(Get-ChildItem:*)'],
      deny: ['PowerShell(Invoke-Expression:*)'],
    })
    const result = await powershellToolHasPermission(
      { command: `Get-ChildItem; Invoke-Expression evil ${pad}` },
      toolContext(ctx),
    )
    expect(result.behavior).toBe('deny')
    expect(result.decisionReason?.type).toBe('rule')
  })

  test('dangerous raw removal target is denied when parsing fails', async () => {
    const result = await powershellToolHasPermission(
      { command: `Remove-Item / ${pad}` },
      toolContext(permContext({})),
    )
    expect(result.behavior).toBe('deny')
    if (result.behavior !== 'deny') throw new Error('expected deny')
    expect(result.message).toContain('Remove-Item on system path')
    expect(result.decisionReason).toEqual({
      type: 'other',
      reason: 'Removal targets a protected system path',
    })
  })

  test('raw background and Break guards force ask when parsing fails', async () => {
    const background = await powershellToolHasPermission(
      { command: `Get-ChildItem & ${pad}` },
      toolContext(permContext({ allow: ['PowerShell(Get-ChildItem:*)'] })),
    )
    expect(background.behavior).toBe('ask')
    expect(background.decisionReason?.type).toBe('other')

    const breakResult = await powershellToolHasPermission(
      { command: `Get-ChildItem -ErrorAction Break ${pad}` },
      toolContext(permContext({ allow: ['PowerShell(Get-ChildItem:*)'] })),
    )
    expect(breakResult.behavior).toBe('ask')
    expect(breakResult.decisionReason).toEqual({
      type: 'other',
      reason: expect.stringContaining('-ErrorAction Break'),
    })
  })

  test('exact allow still works on parse failure unless a raw guard applies', async () => {
    const longExact = `Get-ChildItem ${pad}`
    const allow = await powershellToolHasPermission(
      { command: longExact },
      toolContext(permContext({ allow: [`PowerShell(${longExact})`] })),
    )
    expect(allow.behavior).toBe('allow')

    const guarded = `Get-ChildItem -ErrorAction Break ${pad}`
    const ask = await powershellToolHasPermission(
      { command: guarded },
      toolContext(permContext({ allow: [`PowerShell(${guarded})`] })),
    )
    expect(ask.behavior).toBe('ask')
    expect(ask.decisionReason).toEqual({
      type: 'other',
      reason: expect.stringContaining('-ErrorAction Break'),
    })
  })

  test('unparseable command with no rule asks with malformed-syntax reason', async () => {
    const result = await powershellToolHasPermission(
      { command: `Get-ChildItem ${pad}` },
      toolContext(permContext({})),
    )
    expect(result.behavior).toBe('ask')
    expect(result.decisionReason).toEqual({
      type: 'other',
      reason: expect.stringContaining('malformed syntax'),
    })
  })
})

describe('synthetic AST guards', () => {
  test('read-only detection rejects raw guards and compound cd', () => {
    const parsed = parsedCommands([rawCommand('Get-Process')])
    expect(isReadOnlyCommand('Get-Process', parsed)).toBe(true)
    expect(isReadOnlyCommand('Get-Process', undefined)).toBe(false)
    expect(isReadOnlyCommand('Get-Process &', parsed)).toBe(false)
    expect(isReadOnlyCommand('Get-Process -ErrorAction Break', parsed)).toBe(
      false,
    )

    const compound = parsedCommands([
      rawCommand('Set-Location', ['.']),
      rawCommand('Get-Content', ['a.txt']),
    ])
    expect(
      isReadOnlyCommand('Set-Location .; Get-Content a.txt', compound),
    ).toBe(false)

    const pipeline = parsedPipeline([
      rawCommand('Get-Process'),
      rawCommand('Where-Object'),
    ])
    expect(isReadOnlyCommand('Get-Process | Where-Object', pipeline)).toBe(true)
  })

  test('sync security concerns flag raw guards', () => {
    expect(hasSyncSecurityConcerns('Get-Process')).toBe(false)
    expect(hasSyncSecurityConcerns('Get-Process &')).toBe(true)
    expect(hasSyncSecurityConcerns('Get-Process -ErrorAction Break')).toBe(true)
  })

  test('allowlist rejects application paths, raw Break args, and accepts safe exes', () => {
    const getContent = transformStatement({
      type: 'PipelineAst',
      text: 'Get-Content -Path foo.txt',
      elements: [rawCommand('Get-Content', ['-Path', 'foo.txt'])],
    }).commands[0]!
    expect(isAllowlistedCommand(getContent, 'Get-Content -Path foo.txt')).toBe(
      true,
    )

    const app = transformStatement({
      type: 'PipelineAst',
      text: 'scripts\\Get-Content foo.txt',
      elements: [rawCommand('scripts\\Get-Content', ['foo.txt'])],
    }).commands[0]!
    expect(app.nameType).toBe('application')
    expect(isAllowlistedCommand(app, 'scripts\\Get-Content foo.txt')).toBe(
      false,
    )

    const whereApp = transformStatement({
      type: 'PipelineAst',
      text: 'where.exe foo',
      elements: [rawCommand('where.exe', ['foo'])],
    }).commands[0]!
    expect(whereApp.nameType).toBe('application')
    expect(isAllowlistedCommand(whereApp, 'where.exe foo')).toBe(true)

    const breakArgs = transformStatement({
      type: 'PipelineAst',
      text: 'Get-Content -ErrorAction Break foo.txt',
      elements: [
        rawCommand('Get-Content', ['-ErrorAction', 'Break', 'foo.txt']),
      ],
    }).commands[0]!
    expect(
      isAllowlistedCommand(
        breakArgs,
        'Get-Content -ErrorAction Break foo.txt',
      ),
    ).toBe(false)
  })

  test('checkPermissionMode refuses raw guards in acceptEdits mode', () => {
    const parsed = parsedCommands([
      rawCommand('Set-Content', ['a.txt', 'hi']),
    ])
    const acceptEdits = {
      ...getEmptyToolPermissionContext(),
      mode: 'acceptEdits' as const,
    }

    expect(
      checkPermissionMode(
        { command: 'Set-Content a.txt hi' },
        parsed,
        acceptEdits,
      ),
    ).toMatchObject({ behavior: 'allow' })

    expect(
      checkPermissionMode(
        { command: 'Set-Content a.txt hi &' },
        parsed,
        acceptEdits,
      ),
    ).toMatchObject({ behavior: 'passthrough' })

    expect(
      checkPermissionMode(
        { command: 'Set-Content a.txt hi -ErrorAction Break' },
        parsed,
        acceptEdits,
      ),
    ).toMatchObject({ behavior: 'passthrough' })
  })

  test('checkPathConstraints rejects raw guards and dangerous removals', () => {
    const parsed = parsedCommands([
      rawCommand('Get-Content', ['a.txt']),
    ])
    const ctx = permContext({})

    expect(
      checkPathConstraints({ command: 'Get-Content a.txt &' }, parsed, ctx)
        .behavior,
    ).toBe('ask')
    expect(
      checkPathConstraints(
        { command: 'Get-Content a.txt -ErrorAction Break' },
        parsed,
        ctx,
      ).behavior,
    ).toBe('ask')

    const removal = parsedCommands([rawCommand('Remove-Item', ['/'])])
    const denied = checkPathConstraints(
      { command: 'Remove-Item /' },
      removal,
      ctx,
    )
    expect(denied.behavior).toBe('deny')
    if (denied.behavior !== 'deny') throw new Error('expected deny')
    expect(denied.message).toContain("system path '/'")

    expect(isDangerousRemovalRawPath('/')).toBe(true)
    expect(isDangerousRemovalRawPath('~/')).toBe(true)
    expect(isDangerousRemovalRawPath('./safe.txt')).toBe(false)

    expect(
      checkPathConstraints(
        { command: 'Get-Content a.txt' },
        invalidParsed('Get-Content a.txt'),
        ctx,
      ).behavior,
    ).toBe('passthrough')
  })

  test('powershellCommandIsSafe guards raw operators and parse failures', () => {
    const parsed = parsedCommands([rawCommand('Get-Process')])
    expect(powershellCommandIsSafe('Get-Process', parsed).behavior).toBe(
      'passthrough',
    )
    expect(powershellCommandIsSafe('Get-Process &', parsed).behavior).toBe(
      'ask',
    )
    expect(
      powershellCommandIsSafe('Get-Process -ErrorAction Break', parsed)
        .behavior,
    ).toBe('ask')
    expect(
      powershellCommandIsSafe(
        'Get-Process',
        invalidParsed('Get-Process'),
      ).message,
    ).toBe('Could not parse command for security analysis')
  })

  test('detects symlink-creating New-Item forms', () => {
    expect(
      isSymlinkCreatingCommand({
        name: 'New-Item',
        args: ['-ItemType', 'SymbolicLink'],
      }),
    ).toBe(true)
    expect(
      isSymlinkCreatingCommand({ name: 'ni', args: ['-it:Junction'] }),
    ).toBe(true)
    expect(
      isSymlinkCreatingCommand({ name: 'New-Item', args: ['-ItemType', 'File'] }),
    ).toBe(false)
  })
})
