import { afterEach, beforeEach, describe, expect, jest, test } from 'bun:test'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setCwdState } from '../bootstrap/state.js'

;(globalThis as any).MACRO ??= {
  VERSION: '0.0.0-test',
  BUILD_TIME: 'test',
  PACKAGE_URL: 'test',
}

const temps: string[] = []
const previousCwd = process.cwd()

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix))
  temps.push(dir)
  return dir
}

beforeEach(() => {
  setCwdState(previousCwd)
})

afterEach(async () => {
  setCwdState(previousCwd)
  for (const dir of temps.splice(0)) {
    await rm(dir, { recursive: true, force: true })
  }
  jest.useRealTimers()
})

describe('detectGitWorktreeName', () => {
  test('returns the linked worktree name from the .git gitdir pointer', async () => {
    const { detectGitWorktreeName } = await import('./StatusLine.js')
    const repo = await makeTempDir('claudium-repo-')
    const mainGit = join(repo, '.git')
    const worktreeGitDir = join(mainGit, 'worktrees', 'feature-branch')
    await mkdir(worktreeGitDir, { recursive: true })
    const worktree = await makeTempDir('claudium-wt-')
    await writeFile(
      join(worktree, '.git'),
      `gitdir: ${worktreeGitDir}\n`,
      'utf8',
    )

    expect(detectGitWorktreeName(worktree)).toBe('feature-branch')
    const nested = join(worktree, 'src', 'nested')
    await mkdir(nested, { recursive: true })
    expect(detectGitWorktreeName(nested)).toBe('feature-branch')
  })

  test('returns undefined for a regular repository', async () => {
    const { detectGitWorktreeName } = await import('./StatusLine.js')
    const repo = await makeTempDir('claudium-regular-')
    await mkdir(join(repo, '.git'), { recursive: true })
    expect(detectGitWorktreeName(repo)).toBeUndefined()
  })

  test('returns undefined for non-git directories', async () => {
    const { detectGitWorktreeName } = await import('./StatusLine.js')
    const dir = await makeTempDir('claudium-plain-')
    expect(detectGitWorktreeName(dir)).toBeUndefined()
  })

  test('buildStatusLineCommandInput includes workspace.git_worktree only in linked worktrees', async () => {
    const { buildStatusLineCommandInput } = await import('./StatusLine.js')
    const repo = await makeTempDir('claudium-repo-')
    const worktreeGitDir = join(repo, '.git', 'worktrees', 'wt-name')
    await mkdir(worktreeGitDir, { recursive: true })

    const regular = await makeTempDir('claudium-regular-')
    await mkdir(join(regular, '.git'), { recursive: true })
    setCwdState(regular)
    const regularInput = buildStatusLineCommandInput(
      'default',
      false,
      {},
      [],
      [],
      'test-model',
    )
    expect(regularInput.workspace.git_worktree).toBeUndefined()

    const worktree = await makeTempDir('claudium-wt-')
    await writeFile(join(worktree, '.git'), `gitdir: ${worktreeGitDir}`, 'utf8')
    setCwdState(worktree)
    const worktreeInput = buildStatusLineCommandInput(
      'default',
      false,
      {},
      [],
      [],
      'test-model',
    )
    expect(worktreeInput.workspace.git_worktree).toBe('wt-name')
  })
})

