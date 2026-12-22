import { afterEach, beforeEach, expect, test } from 'bun:test'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { getOriginalCwd, setOriginalCwd } from '../../bootstrap/state.js'
import { clearSystemPromptSections } from '../../constants/systemPromptSections.js'
import { getCwd } from '../../utils/cwd.js'
import { clearResolveGitDirCache } from '../../utils/git/gitFilesystem.js'
import {
  getCurrentWorktreeSession,
  restoreWorktreeSession,
} from '../../utils/worktree.js'
import { setCwd } from '../../utils/Shell.js'
import { EnterWorktreeTool } from './EnterWorktreeTool.js'

const originalCwd = process.cwd()
const originalOrigCwd = getOriginalCwd()
let root: string

function git(args: string[], cwd: string): string {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf-8',
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: 'Test',
      GIT_AUTHOR_EMAIL: 'test@example.com',
      GIT_COMMITTER_NAME: 'Test',
      GIT_COMMITTER_EMAIL: 'test@example.com',
    },
  }).trim()
}

function makeRepo(name = 'repo'): string {
  const repo = join(root, name)
  fs.mkdirSync(repo, { recursive: true })
  git(['init', '-b', 'main'], repo)
  fs.writeFileSync(join(repo, 'a.txt'), 'a')
  git(['add', 'a.txt'], repo)
  git(['commit', '-m', 'init'], repo)
  return repo
}

beforeEach(() => {
  root = fs.mkdtempSync(join(tmpdir(), 'claudium-enter-worktree-test-'))
})

afterEach(() => {
  restoreWorktreeSession(null)
  process.chdir(originalCwd)
  setCwd(originalCwd)
  setOriginalCwd(originalOrigCwd)
  clearResolveGitDirCache()
  clearSystemPromptSections()
  fs.rmSync(root, { recursive: true, force: true })
})

test('input schema accepts optional path and rejects unknown fields', () => {
  const schema = EnterWorktreeTool.inputSchema
  expect(schema.safeParse({}).success).toBe(true)
  expect(schema.safeParse({ name: 'feature' }).success).toBe(true)
  expect(schema.safeParse({ path: '/tmp/some-worktree' }).success).toBe(true)
  expect(schema.safeParse({ unknown: true }).success).toBe(false)
})

test('validateInput rejects when both name and path are provided', async () => {
  const result = await EnterWorktreeTool.validateInput?.(
    {
      name: 'feature',
      path: '/tmp/whatever',
    },
    {} as never,
  )
  expect(result).toEqual({
    result: false,
    message:
      'Provide either "name" (to create a new worktree) or "path" (to switch into an existing worktree), not both.',
    errorCode: 1,
  })
})

test('validateInput rejects invalid path and accepts an existing linked worktree', async () => {
  const repo = makeRepo()
  const linked = join(root, 'linked')
  git(['worktree', 'add', '-b', 'feature', linked, 'HEAD'], repo)
  process.chdir(repo)
  setCwd(repo)
  clearResolveGitDirCache()

  const invalid = await EnterWorktreeTool.validateInput?.(
    {
      path: join(root, 'missing'),
    },
    {} as never,
  )
  expect(invalid?.result).toBe(false)

  const valid = await EnterWorktreeTool.validateInput?.(
    { path: linked },
    {} as never,
  )
  expect(valid).toEqual({ result: true })
})

test('call switches into an existing worktree and rejects when already in a session', async () => {
  const repo = makeRepo()
  const linked = join(root, 'linked')
  git(['worktree', 'add', '-b', 'feature', linked, 'HEAD'], repo)
  process.chdir(repo)
  setCwd(repo)
  clearResolveGitDirCache()

  const previousNodeEnv = process.env.NODE_ENV
  process.env.NODE_ENV = 'test'
  try {
    const result = await EnterWorktreeTool.call(
      { path: linked },
      {} as never,
      {} as never,
      {} as never,
    )
    expect(result.data.worktreePath).toBe(fs.realpathSync(linked))
    expect(result.data.worktreeBranch).toBe('feature')
    expect(result.data.message).toContain('Switched to existing worktree')
    expect(getCwd()).toBe(fs.realpathSync(linked))
    expect(getCurrentWorktreeSession()?.worktreePath).toBe(
      fs.realpathSync(linked),
    )
    expect(getCurrentWorktreeSession()?.originalCwd).toBe(repo)

    const second = await EnterWorktreeTool.validateInput?.(
      {
        path: linked,
      },
      {} as never,
    )
    expect(second).toEqual({
      result: false,
      message: 'Already in a worktree session',
      errorCode: 1,
    })
  } finally {
    if (previousNodeEnv === undefined) {
      delete process.env.NODE_ENV
    } else {
      process.env.NODE_ENV = previousNodeEnv
    }
  }
})
