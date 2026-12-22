import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import {
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  rename,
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
import {
  createFileGuardSnapshot,
  FileSymlinkGuardError,
  readFileSyncWithMetadataGuarded,
  writeTextContentGuarded,
} from '../shared/symlinkGuard.js'
import { FileWriteTool } from '../FileWriteTool/FileWriteTool.js'
import { FileReadTool } from './FileReadTool.js'

const originalCwd = getOriginalCwd()
const originalCwdState = getCwdState()
const savedEnv = new Map<string, string | undefined>()
let root: string
let workspace: string
let outside: string

const canUseTool = (async () => ({ behavior: 'allow' })) as any
const parentMessage = {
  uuid: '00000000-0000-0000-0000-000000000000',
  message: { id: 'msg_test' },
} as any

function makeContext(mode: 'default' | 'acceptEdits' = 'default') {
  const permissionContext = {
    ...getEmptyToolPermissionContext(),
    mode,
  }
  const readFileState = new FileStateCache(100, 25 * 1024 * 1024)
  const context = {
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
    readFileState,
    getAppState: () => ({ toolPermissionContext: permissionContext }),
    setAppState: () => {},
    updateFileHistoryState: () => {},
  } as unknown as ToolUseContext
  return context
}

async function readWithTool(
  filePath: string,
  context: ToolUseContext,
  range?: { offset?: number; limit?: number },
) {
  return FileReadTool.call(
    { file_path: filePath, ...range },
    context,
    canUseTool,
    parentMessage,
  )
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

async function replaceWithSymlink(linkPath: string, targetPath: string) {
  const tempLink = `${linkPath}.tmp-${Math.random().toString(36).slice(2)}`
  await symlink(targetPath, tempLink)
  await rename(tempLink, linkPath)
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'claudium-symlink-guard-'))
  workspace = join(root, 'workspace')
  outside = join(root, 'outside')
  await mkdir(workspace)
  await mkdir(outside)
  setOriginalCwd(workspace)
  setCwdState(workspace)
  for (const [key, value] of [
    ['CLAUDE_CODE_SIMPLE', '1'],
    ['CLAUDE_CODE_DISABLE_FILE_CHECKPOINTING', '1'],
  ] as const) {
    savedEnv.set(key, process.env[key])
    process.env[key] = value
  }
})

afterEach(async () => {
  setOriginalCwd(originalCwd)
  setCwdState(originalCwdState)
  for (const [key, value] of savedEnv) {
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
  savedEnv.clear()
  await rm(root, { recursive: true, force: true })
})

describe('Read tool symlink guard', () => {
  test('reads normal files and legitimate workspace symlinks', async () => {
    const file = join(workspace, 'hello.txt')
    await writeFile(file, 'hello\nworld\n')
    const link = join(workspace, 'alias.txt')
    await symlink('hello.txt', link)

    const context = makeContext()
    const permission = await FileReadTool.checkPermissions(
      { file_path: file },
      context,
    )
    expect(permission.behavior).toBe('allow')
    const result = await readWithTool(file, context)
    expect(result.data.type).toBe('text')
    if (result.data.type === 'text') {
      expect(result.data.file.content).toBe('hello\nworld\n')
      expect(result.data.file.numLines).toBe(3)
      expect(result.data.file.totalLines).toBe(3)
    }
    expect(context.readFileState.get(file)?.content).toBe('hello\nworld\n')

    const linkPermission = await FileReadTool.checkPermissions(
      { file_path: link },
      context,
    )
    expect(linkPermission.behavior).toBe('allow')
    const linkResult = await readWithTool(link, context)
    expect(linkResult.data.type).toBe('text')
    if (linkResult.data.type === 'text') {
      expect(linkResult.data.file.content).toBe('hello\nworld\n')
    }
  })

  test('still deduplicates unchanged reads through the guarded stat', async () => {
    const file = join(workspace, 'dedup.txt')
    await writeFile(file, 'unchanged\n')
    const context = makeContext()

    await FileReadTool.checkPermissions({ file_path: file }, context)
    const first = await readWithTool(file, context)
    expect(first.data.type).toBe('text')

    // No fresh permission check: the tool creates a fresh snapshot and must
    // still be able to stat and dedup safely.
    const second = await readWithTool(file, context)
    expect(second.data.type).toBe('file_unchanged')
  })

  test.skipIf(process.platform === 'win32')(
    'reads large files through the guarded streaming path',
    async () => {
      const file = join(workspace, 'large.txt')
      const line = `${'x'.repeat(99)}\n`
      await writeFile(file, line.repeat(105_000))
      const context = makeContext()

      await FileReadTool.checkPermissions({ file_path: file }, context)
      const result = await readWithTool(file, context, { offset: 1, limit: 2 })
      expect(result.data.type).toBe('text')
      if (result.data.type === 'text') {
        expect(result.data.file.content).toBe(
          `${'x'.repeat(99)}\n${'x'.repeat(99)}`,
        )
        expect(result.data.file.numLines).toBe(2)
        expect(result.data.file.totalLines).toBe(105_001)
      }
    },
  )

  test.skipIf(process.platform === 'win32')(
    'rejects a symlink swapped to an outside target after permission check',
    async () => {
      const allowed = join(workspace, 'allowed.txt')
      const secret = join(outside, 'secret.txt')
      await writeFile(allowed, 'allowed\n')
      await writeFile(secret, 'TOP-SECRET')
      const link = join(workspace, 'link.txt')
      await symlink('allowed.txt', link)

      const context = makeContext()
      const permission = await FileReadTool.checkPermissions(
        { file_path: link },
        context,
      )
      expect(permission.behavior).toBe('allow')

      await replaceWithSymlink(link, secret)
      await expect(readWithTool(link, context)).rejects.toBeInstanceOf(
        FileSymlinkGuardError,
      )
    },
  )

  test.skipIf(process.platform === 'win32')(
    'rejects a regular file replaced by a symlink after permission check',
    async () => {
      const target = join(workspace, 'target.txt')
      const secret = join(outside, 'secret.txt')
      await writeFile(target, 'inside\n')
      await writeFile(secret, 'TOP-SECRET')

      const context = makeContext()
      const permission = await FileReadTool.checkPermissions(
        { file_path: target },
        context,
      )
      expect(permission.behavior).toBe('allow')

      await replaceWithSymlink(target, secret)
      await expect(readWithTool(target, context)).rejects.toBeInstanceOf(
        FileSymlinkGuardError,
      )
    },
  )

  test.skipIf(process.platform === 'win32')(
    'rejects a parent directory symlink swapped after permission check',
    async () => {
      const realDir = join(workspace, 'real-dir')
      await mkdir(realDir)
      await writeFile(join(realDir, 'file.txt'), 'inside\n')
      await writeFile(join(outside, 'file.txt'), 'TOP-SECRET')
      const dirLink = join(workspace, 'dir-link')
      await symlink(realDir, dirLink)
      const file = join(dirLink, 'file.txt')

      const context = makeContext()
      const permission = await FileReadTool.checkPermissions(
        { file_path: file },
        context,
      )
      expect(permission.behavior).toBe('allow')

      await replaceWithSymlink(dirLink, outside)
      await expect(readWithTool(file, context)).rejects.toBeInstanceOf(
        FileSymlinkGuardError,
      )
    },
  )

  test('reads notebooks and images through the guarded handle', async () => {
    const notebook = join(workspace, 'sample.ipynb')
    await writeFile(
      notebook,
      JSON.stringify({
        cells: [
          {
            cell_type: 'markdown',
            source: 'notebook hello',
            metadata: {},
          },
        ],
        metadata: { language_info: { name: 'python' } },
        nbformat: 4,
        nbformat_minor: 5,
      }),
    )
    const image = join(workspace, 'pixel.png')
    const png = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
      'base64',
    )
    await writeFile(image, png)

    const context = makeContext()
    const notebookPermission = await FileReadTool.checkPermissions(
      { file_path: notebook },
      context,
    )
    expect(notebookPermission.behavior).toBe('allow')
    const notebookResult = await readWithTool(notebook, context)
    expect(notebookResult.data.type).toBe('notebook')
    if (notebookResult.data.type === 'notebook') {
      expect(notebookResult.data.file.cells[0]?.source).toBe('notebook hello')
    }

    const imagePermission = await FileReadTool.checkPermissions(
      { file_path: image },
      context,
    )
    expect(imagePermission.behavior).toBe('allow')
    const imageResult = await readWithTool(image, context)
    expect(imageResult.data.type).toBe('image')
    if (imageResult.data.type === 'image') {
      expect(imageResult.data.file.base64.length).toBeGreaterThan(0)
    }
  })

  test('reads inline PDFs through the guarded handle', async () => {
    const pdf = join(workspace, 'sample.pdf')
    await writeFile(pdf, '%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n')
    const context = makeContext()
    const permission = await FileReadTool.checkPermissions(
      { file_path: pdf },
      context,
    )
    expect(permission.behavior).toBe('allow')
    const result = await readWithTool(pdf, context)
    expect(result.data.type).toBe('pdf')
    if (result.data.type === 'pdf') {
      expect(result.data.file.filePath.endsWith('sample.pdf')).toBe(true)
      expect(result.data.file.base64.length).toBeGreaterThan(0)
    }
  })
})

describe('Write tool symlink guard', () => {
  test('creates and updates files normally', async () => {
    const context = makeContext('acceptEdits')
    const created = join(workspace, 'nested', 'created.txt')
    const createPermission = await FileWriteTool.checkPermissions(
      { file_path: created, content: 'created\n' },
      context,
    )
    expect(createPermission.behavior).toBe('allow')
    const createResult = await writeWithTool(created, 'created\n', context)
    expect(createResult.data.type).toBe('create')
    expect(await readFile(created, 'utf8')).toBe('created\n')

    const updated = join(workspace, 'updated.txt')
    await writeFile(updated, 'old\n')
    await seedReadState(context, updated, 'old\n')
    const updatePermission = await FileWriteTool.checkPermissions(
      { file_path: updated, content: 'new\n' },
      context,
    )
    expect(updatePermission.behavior).toBe('allow')
    const updateResult = await writeWithTool(updated, 'new\n', context)
    expect(updateResult.data.type).toBe('update')
    expect(await readFile(updated, 'utf8')).toBe('new\n')
  })

  test.skipIf(process.platform === 'win32')(
    'rejects Write when an existing file is swapped to an outside symlink',
    async () => {
      const file = join(workspace, 'doc.txt')
      const secret = join(outside, 'secret.txt')
      await writeFile(file, 'safe\n')
      await writeFile(secret, 'outside-original\n')
      const context = makeContext('acceptEdits')
      await seedReadState(context, file, 'safe\n')

      const permission = await FileWriteTool.checkPermissions(
        { file_path: file, content: 'overwrite\n' },
        context,
      )
      expect(permission.behavior).toBe('allow')

      await replaceWithSymlink(file, secret)
      await expect(
        writeWithTool(file, 'overwrite\n', context),
      ).rejects.toBeInstanceOf(FileSymlinkGuardError)
      expect(await readFile(secret, 'utf8')).toBe('outside-original\n')
    },
  )

  test.skipIf(process.platform === 'win32')(
    'rejects Write when a new-file target becomes an outside symlink',
    async () => {
      const file = join(workspace, 'new.txt')
      const secret = join(outside, 'secret.txt')
      await writeFile(secret, 'outside-original\n')
      const context = makeContext('acceptEdits')

      const permission = await FileWriteTool.checkPermissions(
        { file_path: file, content: 'new\n' },
        context,
      )
      expect(permission.behavior).toBe('allow')

      await symlink(secret, file)
      await expect(writeWithTool(file, 'new\n', context)).rejects.toBeInstanceOf(
        FileSymlinkGuardError,
      )
      expect(await readFile(secret, 'utf8')).toBe('outside-original\n')
    },
  )

  test.skipIf(process.platform === 'win32')(
    'rejects Write when a parent directory symlink is swapped',
    async () => {
      const realDir = join(workspace, 'real-dir')
      await mkdir(realDir)
      await writeFile(join(realDir, 'file.txt'), 'inside\n')
      await writeFile(join(outside, 'file.txt'), 'outside-original\n')
      const dirLink = join(workspace, 'dir-link')
      await symlink(realDir, dirLink)
      const file = join(dirLink, 'file.txt')
      const context = makeContext('acceptEdits')
      await seedReadState(context, file, 'inside\n')

      const permission = await FileWriteTool.checkPermissions(
        { file_path: file, content: 'overwrite\n' },
        context,
      )
      expect(permission.behavior).toBe('allow')

      await replaceWithSymlink(dirLink, outside)
      await expect(
        writeWithTool(file, 'overwrite\n', context),
      ).rejects.toBeInstanceOf(FileSymlinkGuardError)
      expect(await readFile(join(outside, 'file.txt'), 'utf8')).toBe(
        'outside-original\n',
      )
      expect(await readFile(join(realDir, 'file.txt'), 'utf8')).toBe('inside\n')
    },
  )
})

describe('Edit tool symlink guard', () => {
  test('edits files normally and preserves CRLF line endings', async () => {
    const file = join(workspace, 'crlf.txt')
    await writeFile(file, 'one\r\ntwo\r\n')
    const context = makeContext('acceptEdits')
    await seedReadState(context, file, 'one\ntwo\n')

    const permission = await FileEditTool.checkPermissions(
      { file_path: file, old_string: 'two', new_string: 'three' },
      context,
    )
    expect(permission.behavior).toBe('allow')
    const result = await editWithTool(file, 'two', 'three', context)
    expect(result.data.oldString).toBe('two')
    expect(result.data.newString).toBe('three')
    expect(await readFile(file, 'utf8')).toBe('one\r\nthree\r\n')
  })

  test.skipIf(process.platform === 'win32')(
    'edits a file through a legitimate symlink inside the workspace',
    async () => {
      const actual = join(workspace, 'actual.txt')
      await writeFile(actual, 'v1\n')
      const link = join(workspace, 'alias.txt')
      await symlink('actual.txt', link)
      const context = makeContext('acceptEdits')
      await seedReadState(context, link, 'v1\n')

      const permission = await FileEditTool.checkPermissions(
        { file_path: link, old_string: 'v1', new_string: 'v2' },
        context,
      )
      expect(permission.behavior).toBe('allow')
      await editWithTool(link, 'v1', 'v2', context)
      expect(await readFile(actual, 'utf8')).toBe('v2\n')
      expect((await lstat(link)).isSymbolicLink()).toBe(true)
      expect(await readFile(link, 'utf8')).toBe('v2\n')
    },
  )

  test.skipIf(process.platform === 'win32')(
    'rejects Edit when the target is swapped to an outside symlink after check',
    async () => {
      const file = join(workspace, 'edit.txt')
      const secret = join(outside, 'secret.txt')
      await writeFile(file, 'hello world\n')
      await writeFile(secret, 'outside-keep\n')
      const context = makeContext('acceptEdits')
      await seedReadState(context, file, 'hello world\n')

      const permission = await FileEditTool.checkPermissions(
        { file_path: file, old_string: 'hello', new_string: 'pwned' },
        context,
      )
      expect(permission.behavior).toBe('allow')

      await replaceWithSymlink(file, secret)
      await expect(
        editWithTool(file, 'hello', 'pwned', context),
      ).rejects.toBeInstanceOf(FileSymlinkGuardError)
      expect(await readFile(secret, 'utf8')).toBe('outside-keep\n')
    },
  )

  test.skipIf(process.platform === 'win32')(
    'rejects Edit write-back when the target is replaced after the guarded read',
    async () => {
      const file = join(workspace, 'race.txt')
      await writeFile(file, 'old\n')
      const snapshot = createFileGuardSnapshot(file)
      const meta = readFileSyncWithMetadataGuarded(snapshot)
      expect(meta.exists).toBe(true)
      expect(meta.content).toBe('old\n')

      const replacement = join(workspace, 'replacement.txt')
      await writeFile(replacement, 'replacement\n')
      await rename(replacement, file)

      expect(() =>
        writeTextContentGuarded(
          snapshot,
          'new\n',
          meta.encoding,
          meta.lineEndings,
          { expectedIdentity: meta.identity },
        ),
      ).toThrow(FileSymlinkGuardError)
      expect(await readFile(file, 'utf8')).toBe('replacement\n')
    },
  )

  test.skipIf(process.platform === 'win32')(
    'rejects Edit write-back when the target becomes a symlink after read',
    async () => {
      const file = join(workspace, 'race-link.txt')
      const secret = join(outside, 'secret.txt')
      await writeFile(file, 'old\n')
      await writeFile(secret, 'outside-keep\n')
      const snapshot = createFileGuardSnapshot(file)
      const meta = readFileSyncWithMetadataGuarded(snapshot)

      await replaceWithSymlink(file, secret)
      expect(() =>
        writeTextContentGuarded(
          snapshot,
          'new\n',
          meta.encoding,
          meta.lineEndings,
          { expectedIdentity: meta.identity },
        ),
      ).toThrow(FileSymlinkGuardError)
      expect(await readFile(secret, 'utf8')).toBe('outside-keep\n')
    },
  )
})
