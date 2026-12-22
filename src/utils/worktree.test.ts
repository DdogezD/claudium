import { afterEach, beforeEach, expect, test } from 'bun:test'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setCwdState } from '../bootstrap/state.js'
import { clearResolveGitDirCache } from './git/gitFilesystem.js'
import {
  enterExistingWorktree,
  getCurrentWorktreeSession,
  parseGitDirPointer,
  resolveExistingWorktreePath,
  resolveWorktreeBaseRef,
  restoreWorktreeSession,
} from './worktree.js'

import { setCwd } from './Shell.js'

const originalCwd = process.cwd()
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

beforeEach(() => {
  root = fs.mkdtempSync(join(tmpdir(), 'claudium-worktree-test-'))
})

afterEach(() => {
  restoreWorktreeSession(null)
  process.chdir(originalCwd)
  setCwdState(originalCwd)
  clearResolveGitDirCache()
  fs.rmSync(root, { recursive: true, force: true })
})

test('resolveWorktreeBaseRef defaults to fresh and honours head', () => {
  expect(resolveWorktreeBaseRef(undefined)).toBe('fresh')
  expect(resolveWorktreeBaseRef(null)).toBe('fresh')
  expect(resolveWorktreeBaseRef({})).toBe('fresh')
  expect(resolveWorktreeBaseRef({ worktree: {} })).toBe('fresh')
  expect(resolveWorktreeBaseRef({ worktree: { baseRef: 'fresh' } })).toBe(
    'fresh',
  )
  expect(resolveWorktreeBaseRef({ worktree: { baseRef: 'head' } })).toBe('head')
})

test('parseGitDirPointer parses gitdir pointers and rejects others', () => {
  expect(parseGitDirPointer('gitdir: /tmp/repo/.git/worktrees/wt\n')).toBe(
    '/tmp/repo/.git/worktrees/wt',
  )
  expect(parseGitDirPointer('gitdir: ../.git/worktrees/wt')).toBe(
    '../.git/worktrees/wt',
  )
  expect(parseGitDirPointer('gitdir:')).toBeNull()
  expect(parseGitDirPointer('something else')).toBeNull()
})

test('resolveExistingWorktreePath validates linked worktrees of the same repo', async () => {
  const repo = join(root, 'repo')
  fs.mkdirSync(repo)
  git(['init', '-b', 'main'], repo)
  fs.writeFileSync(join(repo, 'a.txt'), 'a')
  git(['add', 'a.txt'], repo)
  git(['commit', '-m', 'init'], repo)

  const linked = join(root, 'linked')
  git(['worktree', 'add', '-b', 'feature', linked, 'HEAD'], repo)

  process.chdir(repo)
  setCwd(repo)
  clearResolveGitDirCache()
  const resolved = await resolveExistingWorktreePath(linked, repo)
  expect(resolved.worktreePath).toBe(fs.realpathSync(linked))
  expect(fs.realpathSync(resolved.commonDir)).toBe(
    fs.realpathSync(join(repo, '.git')),
  )

  // Main repo working tree is not a linked worktree.
  await expect(resolveExistingWorktreePath(repo, repo)).rejects.toThrow()

  // A plain directory is rejected.
  const plain = join(root, 'plain')
  fs.mkdirSync(plain)
  await expect(resolveExistingWorktreePath(plain, repo)).rejects.toThrow()

  // Missing path is rejected.
  await expect(
    resolveExistingWorktreePath(join(root, 'missing'), repo),
  ).rejects.toThrow()

  // Linked worktree from another repository is rejected.
  const otherRepo = join(root, 'other')
  fs.mkdirSync(otherRepo)
  git(['init', '-b', 'main'], otherRepo)
  fs.writeFileSync(join(otherRepo, 'b.txt'), 'b')
  git(['add', 'b.txt'], otherRepo)
  git(['commit', '-m', 'init'], otherRepo)
  const otherLinked = join(root, 'other-linked')
  git(['worktree', 'add', '-b', 'other-feature', otherLinked, 'HEAD'], otherRepo)
  process.chdir(repo)
  setCwd(repo)
  clearResolveGitDirCache()
  await expect(
    resolveExistingWorktreePath(otherLinked, repo),
  ).rejects.toThrow()
})

test('enterExistingWorktree builds and persists a session for an existing worktree', async () => {
  const repo = join(root, 'repo')
  fs.mkdirSync(repo)
  git(['init', '-b', 'main'], repo)
  fs.writeFileSync(join(repo, 'a.txt'), 'a')
  git(['add', 'a.txt'], repo)
  git(['commit', '-m', 'init'], repo)

  const linked = join(root, 'linked')
  git(['worktree', 'add', '-b', 'feature', linked, 'HEAD'], repo)
  const expectedHead = git(['rev-parse', 'HEAD'], linked)

  process.chdir(repo)
  setCwd(repo)
  clearResolveGitDirCache()
  const previousNodeEnv = process.env.NODE_ENV
  process.env.NODE_ENV = 'test'
  try {
    const session = await enterExistingWorktree(linked, 'session-1')
    expect(session.worktreePath).toBe(fs.realpathSync(linked))
    expect(session.originalCwd).toBe(repo)
    expect(session.worktreeName).toBe('linked')
    expect(session.worktreeBranch).toBe('feature')
    expect(session.originalHeadCommit).toBe(expectedHead)
    expect(session.sessionId).toBe('session-1')
    expect(getCurrentWorktreeSession()).toEqual(session)
  } finally {
    if (previousNodeEnv === undefined) {
      delete process.env.NODE_ENV
    } else {
      process.env.NODE_ENV = previousNodeEnv
    }
  }
})
