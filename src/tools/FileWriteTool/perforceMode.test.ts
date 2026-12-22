import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import {
  chmod,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  stat,
  symlink,
  writeFile,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  getCwdState,
  getOriginalCwd,
  setCwdState,
  setOriginalCwd,
} from '../../bootstrap/state.js'
import { getEmptyToolPermissionContext, type ToolUseContext } from '../../Tool.js'
import { FileStateCache } from '../../utils/fileStateCache.js'
import { FileEditTool } from '../FileEditTool/FileEditTool.js'
import { NotebookEditTool } from '../NotebookEditTool/NotebookEditTool.js'
import { assertFileWritableForPerforce } from '../shared/symlinkGuard.js'
import { FileWriteTool } from './FileWriteTool.js'

const originalCwd = getOriginalCwd()
const originalCwdState = getCwdState()
const savedEnv = new Map<string, string | undefined>()
const readOnlyFiles: string[] = []
let root: string
let workspace: string
let outside: string

const canUseTool = (async () => ({ behavior: 'allow' })) as any
const parentMessage = {
  uuid: '00000000-0000-0000-0000-000000000000',
  message: { id: 'msg_test' },
} as any

function makeContext(): ToolUseContext {
  const permissionContext = {
    ...getEmptyToolPermissionContext(),
    mode: 'acceptEdits' as const,
  }
  return {
    abortController: new AbortController(),
    options: {
      tools: [],
      commands: [],
      debug: false,
      mainLoopModel: 'claude-sonnet-4-5',
      verbose: false,
      thinkingConfig: { type: 'disabled' },
      mcpClients: [],
      mcpResources: {},
      isNonInteractiveSession: false,
      agentDefinitions: {},
    },
    messages: [],
    readFileState: new FileStateCache(100, 25 * 1024 * 1024),
    getAppState: () => ({ toolPermissionContext: permissionContext }),
    setAppState: () => {},
    updateFileHistoryState: () => {},
    updateAttributionState: () => {},
    toolDecisions: new Map(),
  } as unknown as ToolUseContext
}

async function seedReadState(
  context: ToolUseContext,
  filePath: string,
  content: string,
) {
  const info = await stat(filePath)
  context.readFileState.set(filePath, {
    content,
    timestamp: Math.floor(info.mtimeMs),
    offset: undefined,
    limit: undefined,
  })
}

async function makeReadOnly(filePath: string): Promise<void> {
  await chmod(filePath, 0o444)
  readOnlyFiles.push(filePath)
}

async function writeWithTool(
  filePath: string,
  content: string,
  context: ToolUseContext,
) {
  return FileWriteTool.call(
    { file_path: filePath, content },
    context,
    canUseTool,
    parentMessage,
  )
}

async function editWithTool(
  filePath: string,
  oldString: string,
  newString: string,
  context: ToolUseContext,
) {
  return FileEditTool.call(
    {
      file_path: filePath,
      old_string: oldString,
      new_string: newString,
      replace_all: false,
    },
    context,
    canUseTool,
    parentMessage,
  )
}

async function notebookEditWithTool(
  filePath: string,
  newSource: string,
  context: ToolUseContext,
) {
  return NotebookEditTool.call(
    {
      notebook_path: filePath,
      edit_mode: 'replace',
      new_source: newSource,
    },
    context,
    canUseTool,
    parentMessage,
  )
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'claudium-perforce-'))
  workspace = join(root, 'workspace')
  outside = join(root, 'outside')
  await mkdir(workspace)
  await mkdir(outside)
  setOriginalCwd(workspace)
  setCwdState(workspace)
  for (const [key, value] of [
    ['CLAUDE_CODE_SIMPLE', '1'],
    ['CLAUDE_CODE_DISABLE_FILE_CHECKPOINTING', '1'],
    ['CLAUDE_CODE_PERFORCE_MODE', undefined],
  ] as const) {
    savedEnv.set(key, process.env[key])
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
})

afterEach(async () => {
  setOriginalCwd(originalCwd)
  setCwdState(originalCwdState)
  for (const file of readOnlyFiles.splice(0)) {
    try {
      await chmod(file, 0o644)
    } catch {
      // Ignore cleanup errors for removed files.
    }
  }
  for (const [key, value] of savedEnv) {
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
  savedEnv.clear()
  await rm(root, { recursive: true, force: true })
})

describe('CLAUDE_CODE_PERFORCE_MODE', () => {
  test.skipIf(process.platform === 'win32')(
    'refuses to edit a read-only file and prints the p4 edit hint',
    async () => {
      process.env.CLAUDE_CODE_PERFORCE_MODE = '1'
      const file = join(workspace, 'readonly.ts')
      await writeFile(file, 'original\n')
      await makeReadOnly(file)
      const context = makeContext()
      await seedReadState(context, file, 'original\n')

      await expect(writeWithTool(file, 'changed\n', context)).rejects.toThrow(
        `p4 edit ${file}`,
      )
      await expect(
        editWithTool(file, 'original', 'changed', context),
      ).rejects.toThrow(`p4 edit ${file}`)
      expect(await readFile(file, 'utf8')).toBe('original\n')
    },
  )

  test.skipIf(process.platform === 'win32')(
    'refuses NotebookEdit on a read-only notebook with the p4 edit hint',
    async () => {
      process.env.CLAUDE_CODE_PERFORCE_MODE = '1'
      const file = join(workspace, 'readonly.ipynb')
      const original = JSON.stringify({
        cells: [
          {
            cell_type: 'code',
            id: 'cell-1',
            source: 'print(1)',
            metadata: {},
            execution_count: null,
            outputs: [],
          },
        ],
        metadata: { language_info: { name: 'python' } },
        nbformat: 4,
        nbformat_minor: 5,
      })
      await writeFile(file, original)
      await makeReadOnly(file)
      const context = makeContext()
      await seedReadState(context, file, original)

      const result = await notebookEditWithTool(file, 'print(2)', context)
      expect(result.data.error).toContain(`p4 edit ${file}`)
      expect(await readFile(file, 'utf8')).toBe(original)
    },
  )

  test.skipIf(process.platform === 'win32')(
    'still allows creating new files and editing writable files',
    async () => {
      process.env.CLAUDE_CODE_PERFORCE_MODE = '1'
      const newFile = join(workspace, 'new.ts')
      const context = makeContext()
      const created = await writeWithTool(newFile, 'created\n', context)
      expect(created.data.type).toBe('create')
      expect(await readFile(newFile, 'utf8')).toBe('created\n')

      const editable = join(workspace, 'editable.ts')
      await writeFile(editable, 'original\n')
      await seedReadState(context, editable, 'original\n')
      await editWithTool(editable, 'original', 'changed', context)
      expect(await readFile(editable, 'utf8')).toBe('changed\n')
    },
  )

  test.skipIf(process.platform === 'win32')(
    'allows overwriting a read-only file when Perforce mode is off',
    async () => {
      delete process.env.CLAUDE_CODE_PERFORCE_MODE
      const file = join(workspace, 'readonly.ts')
      await writeFile(file, 'original\n')
      await makeReadOnly(file)
      const context = makeContext()
      await seedReadState(context, file, 'original\n')

      const result = await writeWithTool(file, 'changed\n', context)
      expect(result.data.type).toBe('update')
      expect(await readFile(file, 'utf8')).toBe('changed\n')
    },
  )

  test.skipIf(process.platform === 'win32')(
    'checks the resolved symlink target read-only bit',
    async () => {
      process.env.CLAUDE_CODE_PERFORCE_MODE = '1'
      const target = join(outside, 'target.ts')
      await writeFile(target, 'original\n')
      await makeReadOnly(target)
      const link = join(workspace, 'link.ts')
      await symlink(target, link)
      const context = makeContext()

      await expect(writeWithTool(link, 'changed\n', context)).rejects.toThrow(
        `p4 edit ${link}`,
      )
      expect(await readFile(target, 'utf8')).toBe('original\n')
    },
  )

  test('assertFileWritableForPerforce is a no-op when the env var is off', () => {
    delete process.env.CLAUDE_CODE_PERFORCE_MODE
    expect(() =>
      assertFileWritableForPerforce(join(workspace, 'missing.ts')),
    ).not.toThrow()
  })
})
