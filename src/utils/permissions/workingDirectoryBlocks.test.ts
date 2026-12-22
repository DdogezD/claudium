import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  getAllowedSettingSources,
  getCwdState,
  getOriginalCwd,
  setAllowedSettingSources,
  setCwdState,
  setFlagSettingsInline,
  setOriginalCwd,
} from '../../bootstrap/state.js'
import {
  getEmptyToolPermissionContext,
  type ToolPermissionContext,
  type ToolUseContext,
} from '../../Tool.js'
import { FileEditTool } from '../../tools/FileEditTool/FileEditTool.js'
import { FileReadTool } from '../../tools/FileReadTool/FileReadTool.js'
import { FileWriteTool } from '../../tools/FileWriteTool/FileWriteTool.js'
import { NotebookEditTool } from '../../tools/NotebookEditTool/NotebookEditTool.js'
import { clearMdmSettingsCache } from '../settings/mdm/settings.js'
import {
  resetSettingsCache,
  setCachedSettingsForSource,
  setSessionSettingsCache,
} from '../settings/settingsCache.js'
import { SettingsSchema } from '../settings/types.js'
import { isWorkingDirectoryBlockEnabled } from './filesystem.js'
import { hasPermissionsToUseTool } from './permissions.js'

if ((globalThis as { MACRO?: unknown }).MACRO === undefined) {
  ;(globalThis as { MACRO?: unknown }).MACRO = {
    VERSION: 'test',
    BUILD_TIME: 'test',
    PACKAGE_URL: 'test',
  }
}

const originalCwd = getOriginalCwd()
const originalCwdState = getCwdState()
const originalSources = getAllowedSettingSources()
const originalConfigDir = process.env.CLAUDE_CONFIG_DIR
let root: string
let workspace: string
let outside: string
let configDir: string

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'claudium-working-dir-block-'))
  workspace = join(root, 'workspace')
  outside = join(root, 'outside')
  configDir = join(root, 'config')
  await mkdir(workspace)
  await mkdir(outside)
  await mkdir(configDir)
  process.env.CLAUDE_CONFIG_DIR = configDir
  setOriginalCwd(workspace)
  setCwdState(workspace)
  setAllowedSettingSources(originalSources)
  setFlagSettingsInline(null)
  clearMdmSettingsCache()
  resetSettingsCache()
})

afterEach(async () => {
  resetSettingsCache()
  clearMdmSettingsCache()
  setFlagSettingsInline(null)
  setAllowedSettingSources(originalSources)
  setOriginalCwd(originalCwd)
  setCwdState(originalCwdState)
  if (originalConfigDir === undefined) {
    delete process.env.CLAUDE_CONFIG_DIR
  } else {
    process.env.CLAUDE_CONFIG_DIR = originalConfigDir
  }
  await rm(root, { recursive: true, force: true })
})

function makeContext(
  permission: Partial<ToolPermissionContext> = {},
): ToolUseContext {
  const toolPermissionContext = {
    ...getEmptyToolPermissionContext(),
    ...permission,
  } as ToolPermissionContext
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
      toolPermissionContext,
      sessionHooks: new Map(),
    }),
    setAppState: () => {},
    updateFileHistoryState: () => {},
    updateAttributionState: () => {},
    toolDecisions: new Map(),
  } as unknown as ToolUseContext
}

function installPermissions(
  permissions: Record<string, unknown>,
  extraSources: Partial<Record<'userSettings' | 'projectSettings' | 'localSettings' | 'flagSettings' | 'policySettings', Record<string, unknown> | null>> = {},
): void {
  resetSettingsCache()
  setCachedSettingsForSource('userSettings', (extraSources.userSettings ?? null) as never)
  setCachedSettingsForSource('projectSettings', (extraSources.projectSettings ?? null) as never)
  setCachedSettingsForSource('localSettings', (extraSources.localSettings ?? null) as never)
  setCachedSettingsForSource('flagSettings', (extraSources.flagSettings ?? null) as never)
  setCachedSettingsForSource('policySettings', (extraSources.policySettings ?? null) as never)
  setSessionSettingsCache({
    settings: { permissions } as never,
    errors: [],
  })
}

async function checkPermission(
  tool: unknown,
  input: Record<string, unknown>,
  context: ToolUseContext,
) {
  return hasPermissionsToUseTool(
    tool as never,
    input,
    context,
    {} as never,
    'toolu_test',
  )
}

describe('working-directory block settings schema', () => {
  test('accepts the boolean settings and rejects non-booleans', () => {
    const valid = SettingsSchema().safeParse({
      permissions: {
        blockWritesOutsideWorkingDirectories: true,
        blockReadsOutsideWorkingDirectories: false,
        webFetchAllowRulesSkipAsk: true,
      },
    })
    expect(valid.success).toBe(true)
    for (const key of [
      'blockWritesOutsideWorkingDirectories',
      'blockReadsOutsideWorkingDirectories',
    ]) {
      expect(
        SettingsSchema().safeParse({ permissions: { [key]: 'yes' } }).success,
      ).toBe(false)
    }
  })

  test('a true in any settings source wins over false in a higher-priority source', () => {
    resetSettingsCache()
    setCachedSettingsForSource('userSettings', {
      permissions: { blockWritesOutsideWorkingDirectories: true },
    })
    setCachedSettingsForSource('policySettings', {
      permissions: { blockWritesOutsideWorkingDirectories: false },
    })
    setSessionSettingsCache({
      settings: {
        permissions: { blockWritesOutsideWorkingDirectories: false },
      } as never,
      errors: [],
    })

    expect(
      isWorkingDirectoryBlockEnabled('blockWritesOutsideWorkingDirectories'),
    ).toBe(true)
    expect(
      isWorkingDirectoryBlockEnabled('blockReadsOutsideWorkingDirectories'),
    ).toBe(false)
  })
})

describe('blockWritesOutsideWorkingDirectories', () => {
  test('denies Write, Edit, and NotebookEdit outside working directories even in bypassPermissions', async () => {
    const outsideText = join(outside, 'secret.txt')
    const outsideNotebook = join(outside, 'notebook.ipynb')
    await writeFile(outsideText, 'original\n')
    await writeFile(outsideNotebook, JSON.stringify({ cells: [] }))
    installPermissions({ blockWritesOutsideWorkingDirectories: true })
    const context = makeContext({ mode: 'bypassPermissions' })

    for (const [tool, input] of [
      [
        FileWriteTool,
        { file_path: outsideText, content: 'changed\n' },
      ],
      [
        FileEditTool,
        {
          file_path: outsideText,
          old_string: 'original',
          new_string: 'changed',
        },
      ],
      [
        NotebookEditTool,
        {
          notebook_path: outsideNotebook,
          new_source: 'print(1)',
          edit_mode: 'replace',
        },
      ],
    ] as const) {
      const result = await checkPermission(tool, input, context)
      expect(result.behavior).toBe('deny')
      if (result.behavior === 'deny') {
        expect(result.message).toContain('/add-dir')
        expect(result.message).toContain('blockWritesOutsideWorkingDirectories')
      }
    }
  })

  test('denies settings files even when they are inside a working directory', async () => {
    await mkdir(join(workspace, '.claude'), { recursive: true })
    const settingsFile = join(workspace, '.claude', 'settings.json')
    installPermissions({ blockWritesOutsideWorkingDirectories: true })
    const context = makeContext({ mode: 'bypassPermissions' })

    const result = await checkPermission(
      FileWriteTool,
      { file_path: settingsFile, content: '{}' },
      context,
    )
    expect(result.behavior).toBe('deny')
    if (result.behavior === 'deny') {
      expect(result.message).toContain('settings')
      expect(result.message).toContain('blockWritesOutsideWorkingDirectories')
    }
  })

  test('cannot be lifted by edit allow rules in bypassPermissions', async () => {
    const outsideFile = join(outside, 'allow-ruled.txt')
    await writeFile(outsideFile, 'original\n')
    installPermissions({ blockWritesOutsideWorkingDirectories: true })
    const context = makeContext({
      mode: 'bypassPermissions',
      alwaysAllowRules: {
        userSettings: [
          'Write',
          'Edit',
          'NotebookEdit',
          `Edit(//${outsideFile.slice(1)})`,
        ],
      },
    })

    const result = await checkPermission(
      FileWriteTool,
      { file_path: outsideFile, content: 'changed\n' },
      context,
    )
    expect(result.behavior).toBe('deny')
    if (result.behavior === 'deny') {
      expect(result.message).toContain('/add-dir')
    }
  })

  test('allows paths inside working directories and additional directories', async () => {
    const insideFile = join(workspace, 'inside.txt')
    const settingsExtra = join(root, 'settings-extra')
    const contextExtra = join(root, 'context-extra')
    await mkdir(settingsExtra)
    await mkdir(contextExtra)
    const settingsExtraFile = join(settingsExtra, 'a.txt')
    const contextExtraFile = join(contextExtra, 'b.txt')
    await writeFile(insideFile, 'original\n')
    await writeFile(settingsExtraFile, 'original\n')
    await writeFile(contextExtraFile, 'original\n')

    installPermissions({
      blockWritesOutsideWorkingDirectories: true,
      additionalDirectories: [settingsExtra],
    })
    const context = makeContext({
      mode: 'acceptEdits',
      additionalWorkingDirectories: new Map([
        [contextExtra, { path: contextExtra, source: 'session' as const }],
      ]),
    })

    for (const file of [insideFile, settingsExtraFile, contextExtraFile]) {
      const result = await checkPermission(
        FileWriteTool,
        { file_path: file, content: 'updated\n' },
        context,
      )
      expect(result.behavior).toBe('allow')
    }
  })

  test('without the setting bypassPermissions can write outside working directories', async () => {
    const outsideFile = join(outside, 'free.txt')
    installPermissions({})
    const context = makeContext({ mode: 'bypassPermissions' })

    const result = await checkPermission(
      FileWriteTool,
      { file_path: outsideFile, content: 'ok\n' },
      context,
    )
    expect(result.behavior).toBe('allow')
  })
})

describe('blockReadsOutsideWorkingDirectories', () => {
  test('denies reads outside working directories in bypassPermissions and allows working-directory reads', async () => {
    const outsideFile = join(outside, 'secret.txt')
    const insideFile = join(workspace, 'inside.txt')
    await writeFile(outsideFile, 'secret\n')
    await writeFile(insideFile, 'inside\n')
    installPermissions({ blockReadsOutsideWorkingDirectories: true })
    const context = makeContext({ mode: 'bypassPermissions' })

    const denied = await checkPermission(
      FileReadTool,
      { file_path: outsideFile },
      context,
    )
    expect(denied.behavior).toBe('deny')
    if (denied.behavior === 'deny') {
      expect(denied.message).toContain('/add-dir')
      expect(denied.message).toContain('blockReadsOutsideWorkingDirectories')
    }

    const allowed = await checkPermission(
      FileReadTool,
      { file_path: insideFile },
      context,
    )
    expect(allowed.behavior).toBe('allow')
  })

  test('cannot be lifted by read allow rules in bypassPermissions', async () => {
    const outsideFile = join(outside, 'allow-ruled.txt')
    await writeFile(outsideFile, 'secret\n')
    installPermissions({ blockReadsOutsideWorkingDirectories: true })
    const context = makeContext({
      mode: 'bypassPermissions',
      alwaysAllowRules: {
        userSettings: ['Read', `Read(//${outsideFile.slice(1)})`],
      },
    })

    const result = await checkPermission(
      FileReadTool,
      { file_path: outsideFile },
      context,
    )
    expect(result.behavior).toBe('deny')
  })

  test('allows Claude Code internal files outside working directories', async () => {
    const internalDir = join(configDir, 'skills', 'demo')
    await mkdir(internalDir, { recursive: true })
    const internalFile = join(internalDir, 'SKILL.md')
    await writeFile(internalFile, 'skill\n')
    installPermissions({ blockReadsOutsideWorkingDirectories: true })
    const context = makeContext({ mode: 'bypassPermissions' })

    const result = await checkPermission(
      FileReadTool,
      { file_path: internalFile },
      context,
    )
    expect(result.behavior).toBe('allow')
  })

  test('without the setting bypassPermissions can read outside working directories', async () => {
    const outsideFile = join(outside, 'free.txt')
    await writeFile(outsideFile, 'ok\n')
    installPermissions({})
    const context = makeContext({ mode: 'bypassPermissions' })

    const result = await checkPermission(
      FileReadTool,
      { file_path: outsideFile },
      context,
    )
    expect(result.behavior).toBe('allow')
  })
})
