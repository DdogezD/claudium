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


describe('status line refreshInterval', () => {
  test('schema accepts positive integers and rejects invalid values', async () => {
    const { SettingsSchema } = await import('../utils/settings/types.js')
    const parsed = SettingsSchema().parse({
      statusLine: {
        type: 'command',
        command: 'echo hi',
        refreshInterval: 5,
      },
    })
    expect(parsed.statusLine?.refreshInterval).toBe(5)

    for (const invalid of [0, -1, 1.5]) {
      const res = SettingsSchema().safeParse({
        statusLine: {
          type: 'command',
          command: 'echo hi',
          refreshInterval: invalid,
        },
      })
      expect(res.success).toBe(false)
    }
  })

  test('getStatusLineRefreshIntervalMs converts seconds and ignores unset/invalid', async () => {
    const { getStatusLineRefreshIntervalMs } = await import('./StatusLine.js')
    expect(getStatusLineRefreshIntervalMs(5)).toBe(5000)
    expect(getStatusLineRefreshIntervalMs(1)).toBe(1000)
    expect(getStatusLineRefreshIntervalMs(undefined)).toBeUndefined()
    expect(getStatusLineRefreshIntervalMs(0)).toBeUndefined()
    expect(getStatusLineRefreshIntervalMs(-2)).toBeUndefined()
    expect(getStatusLineRefreshIntervalMs(Number.NaN)).toBeUndefined()
  })

  test('scheduleStatusLineRefresh ticks on the configured interval and cleans up', async () => {
    const { scheduleStatusLineRefresh } = await import('./StatusLine.js')
    jest.useFakeTimers()

    let noTimerCalls = 0
    const noopCleanup = scheduleStatusLineRefresh(undefined, () => {
      noTimerCalls++
    })
    jest.advanceTimersByTime(10_000)
    expect(noTimerCalls).toBe(0)
    noopCleanup()

    let calls = 0
    const cleanup = scheduleStatusLineRefresh(2, () => {
      calls++
    })
    jest.advanceTimersByTime(4_000)
    expect(calls).toBe(2)
    jest.advanceTimersByTime(2_000)
    expect(calls).toBe(3)
    cleanup()
    jest.advanceTimersByTime(10_000)
    expect(calls).toBe(3)
  })
})
