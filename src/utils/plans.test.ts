import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { randomUUID } from 'crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import {
  getPlanSlugCache,
  getSessionId,
  getSessionProjectDir,
  isSessionPersistenceDisabled,
  setCwdState,
  setOriginalCwd,
  setSessionPersistenceDisabled,
  switchSession,
} from '../bootstrap/state.js'
import type { SessionId } from '../types/ids.js'
import type { LogOption } from '../types/logs.js'
import type { AssistantMessage, SystemFileSnapshotMessage, UserMessage } from '../types/message.js'
import { getCwd } from './cwd.js'
import { resetSettingsCache } from './settings/settingsCache.js'
import {
  clearAllPlanSlugs,
  clearPlanSlug,
  copyPlanForFork,
  copyPlanForResume,
  extractPlanTitle,
  getPlan,
  getPlanFilePath,
  getPlanSlug,
  getPlansDirectory,
  setPlanSlug,
} from './plans.js'
import {
  clearSessionMessagesCache,
  flushSessionStorage,
  getTranscriptPath,
  resetProjectFlushStateForTesting,
  resetProjectForTesting,
  setSessionFileForTesting,
} from './sessionStorage.js'

const originalSession = getSessionId()
const originalProjectDir = getSessionProjectDir()
const originalDisabled = isSessionPersistenceDisabled()
const originalCwd = process.cwd()
const originalConfig = process.env.CLAUDE_CONFIG_DIR
const originalHome = process.env.HOME
const originalEnvironmentKind = process.env.CLAUDE_CODE_ENVIRONMENT_KIND

let root: string
let cfg: string
let sessionId: SessionId

function transcriptEntries(): Array<Record<string, any>> {
  const path = getTranscriptPath()
  if (!existsSync(path)) return []
  return readFileSync(path, 'utf8')
    .trim()
    .split('\n')
    .filter(Boolean)
    .map(line => JSON.parse(line))
}

function makeLog(overrides: Partial<LogOption> = {}): LogOption {
  return {
    date: '',
    messages: [],
    value: 0,
    created: new Date(),
    modified: new Date(),
    firstPrompt: '',
    messageCount: 0,
    isSidechain: false,
    ...overrides,
  }
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'claudium-plans-'))
  cfg = join(root, 'cfg')
  const home = join(root, 'home')
  const workspace = join(root, 'workspace')
  mkdirSync(cfg, { recursive: true })
  mkdirSync(home, { recursive: true })
  mkdirSync(workspace, { recursive: true })
  process.env.HOME = home
  process.env.CLAUDE_CONFIG_DIR = cfg
  process.env.TEST_ENABLE_SESSION_PERSISTENCE = '1'
  delete process.env.CLAUDE_CODE_ENVIRONMENT_KIND
  setOriginalCwd(workspace)
  setCwdState(workspace)
  process.chdir(workspace)
  switchSession(originalSession, originalProjectDir)
  setSessionPersistenceDisabled(false)
  resetSettingsCache()
  getPlansDirectory.cache.clear?.()
  resetProjectForTesting()
  clearSessionMessagesCache()
  clearAllPlanSlugs()
  sessionId = randomUUID() as SessionId
  switchSession(sessionId, join(root, 'project'))
  setSessionFileForTesting(getTranscriptPath())
})

afterEach(async () => {
  await flushSessionStorage()
  resetProjectFlushStateForTesting()
  resetProjectForTesting()
  clearSessionMessagesCache()
  clearAllPlanSlugs()
  resetSettingsCache()
  getPlansDirectory.cache.clear?.()
  switchSession(originalSession, originalProjectDir)
  setSessionPersistenceDisabled(originalDisabled)
  setOriginalCwd(originalCwd)
  setCwdState(originalCwd)
  process.chdir(originalCwd)
  if (originalConfig === undefined) delete process.env.CLAUDE_CONFIG_DIR
  else process.env.CLAUDE_CONFIG_DIR = originalConfig
  if (originalHome === undefined) delete process.env.HOME
  else process.env.HOME = originalHome
  if (originalEnvironmentKind === undefined)
    delete process.env.CLAUDE_CODE_ENVIRONMENT_KIND
  else process.env.CLAUDE_CODE_ENVIRONMENT_KIND = originalEnvironmentKind
  delete process.env.TEST_ENABLE_SESSION_PERSISTENCE
  rmSync(root, { recursive: true, force: true })
})

describe('plan slug caching and persistence', () => {
  test('getPlanSlug caches, avoids existing files and persists the current session slug', () => {
    const plansDir = getPlansDirectory()
    expect(plansDir).toBe(join(cfg, 'plans'))
    expect(getPlanSlug()).toBe(getPlanSlug())
    const slug = getPlanSlug()
    expect(getPlanSlugCache().get(sessionId)).toBe(slug)
    expect(transcriptEntries().filter(e => e.type === 'plan-slug')).toEqual([
      { type: 'plan-slug', slug, sessionId },
    ])
  })

  test('set, clear and clearAll manage the slug cache and persistence', () => {
    const slug = 'resume-slug'
    setPlanSlug(sessionId, slug)
    expect(getPlanSlugCache().get(sessionId)).toBe(slug)
    expect(transcriptEntries().filter(e => e.type === 'plan-slug')).toEqual([
      { type: 'plan-slug', slug, sessionId },
    ])

    const other = randomUUID() as SessionId
    setPlanSlug(other, 'other-slug')
    expect(getPlanSlugCache().get(other)).toBe('other-slug')
    expect(getPlanSlug(other)).toBe('other-slug')
    expect(transcriptEntries().filter(e => e.type === 'plan-slug')).toHaveLength(1)

    clearPlanSlug()
    expect(getPlanSlugCache().has(sessionId)).toBe(false)
    clearAllPlanSlugs()
    expect(getPlanSlugCache().size).toBe(0)
  })

  test('getPlanFilePath and getPlan read the cached plan and return null when missing', () => {
    const slug = 'plan-file-slug'
    setPlanSlug(sessionId, slug)
    const filePath = getPlanFilePath()
    expect(filePath).toBe(join(getPlansDirectory(), `${slug}.md`))
    expect(getPlan()).toBeNull()
    writeFileSync(filePath, '# Ship it\n\nDetails')
    expect(getPlan()).toBe('# Ship it\n\nDetails')
    expect(getPlanFilePath('agent-1' as any)).toBe(
      join(getPlansDirectory(), `${slug}-agent-agent-1.md`),
    )
  })

  test('extractPlanTitle prefers the first heading and truncates long titles', () => {
    expect(extractPlanTitle('# Heading\n\nBody')).toBe('Heading')
    expect(extractPlanTitle('\n  First line\nMore text')).toBe('First line')
    expect(extractPlanTitle('')).toBe('')
    const long = 'x'.repeat(100)
    expect(extractPlanTitle(`# ${long}`)).toBe(`${'x'.repeat(79)}…`)
  })

  test('plansDirectory setting inside the project is honored and outside is ignored', () => {
    const workspace = join(root, 'workspace')
    writeFileSync(
      join(cfg, 'settings.json'),
      JSON.stringify({ plansDirectory: '.plans' }),
    )
    resetSettingsCache()
    getPlansDirectory.cache.clear?.()
    expect(getPlansDirectory()).toBe(join(workspace, '.plans'))

    writeFileSync(
      join(cfg, 'settings.json'),
      JSON.stringify({ plansDirectory: '../../outside' }),
    )
    resetSettingsCache()
    getPlansDirectory.cache.clear?.()
    expect(getPlansDirectory()).toBe(join(cfg, 'plans'))
    expect(getCwd()).toBe(workspace)
  })
})

describe('copying plans on resume and fork', () => {
  test('copyPlanForResume reuses the logged slug and succeeds when the plan file exists', async () => {
    const slug = 'resume-plan'
    setPlanSlug(sessionId, slug)
    const planPath = join(getPlansDirectory(), `${slug}.md`)
    writeFileSync(planPath, '# Resumed plan')

    expect(await copyPlanForResume(makeLog())).toBe(false)

    const target = randomUUID() as SessionId
    expect(await copyPlanForResume(makeLog({ planSlug: slug }), target)).toBe(true)
    expect(getPlanSlugCache().get(target)).toBe(slug)

    // Fallback to the slug stored on transcript messages when log.planSlug is absent.
    const fromMessage = randomUUID() as SessionId
    expect(
      await copyPlanForResume(
        makeLog({ messages: [{ slug } as any] }),
        fromMessage,
      ),
    ).toBe(true)
    expect(getPlanSlugCache().get(fromMessage)).toBe(slug)
  })

  test('copyPlanForResume returns false for a missing local plan file', async () => {
    const slug = 'missing-plan'
    const target = randomUUID() as SessionId
    expect(await copyPlanForResume(makeLog({ planSlug: slug }), target)).toBe(false)
    expect(getPlanSlugCache().get(target)).toBe(slug)
  })

  test('copyPlanForResume recovers a missing plan from a file snapshot or message history in remote sessions', async () => {
    const slug = 'remote-plan'
    const target = randomUUID() as SessionId
    const snapshot: SystemFileSnapshotMessage = {
      type: 'system',
      subtype: 'file_snapshot',
      content: 'File snapshot',
      level: 'info',
      isMeta: true,
      uuid: randomUUID() as any,
      timestamp: new Date().toISOString(),
      snapshotFiles: [
        { key: 'plan', path: `/plans/${slug}.md`, content: '# Snapshot plan' },
      ],
    }
    process.env.CLAUDE_CODE_ENVIRONMENT_KIND = 'byoc'
    expect(
      await copyPlanForResume(
        makeLog({ planSlug: slug, messages: [snapshot as any] }),
        target,
      ),
    ).toBe(true)
    expect(readFileSync(join(getPlansDirectory(), `${slug}.md`), 'utf8')).toBe(
      '# Snapshot plan',
    )

    const messageSlug = 'remote-message-plan'
    const userMessage: UserMessage = {
      type: 'user',
      uuid: randomUUID() as any,
      timestamp: new Date().toISOString(),
      message: { role: 'user', content: 'continue' },
      planContent: '# Message plan',
    }
    expect(
      await copyPlanForResume(
        makeLog({ planSlug: messageSlug, messages: [userMessage as any] }),
        randomUUID() as SessionId,
      ),
    ).toBe(true)
    expect(
      readFileSync(join(getPlansDirectory(), `${messageSlug}.md`), 'utf8'),
    ).toBe('# Message plan')

    const toolSlug = 'remote-tool-plan'
    const assistant: AssistantMessage = {
      type: 'assistant',
      uuid: randomUUID() as any,
      timestamp: new Date().toISOString(),
      message: {
        id: 'msg',
        type: 'message',
        role: 'assistant',
        model: 'test',
        stop_reason: 'tool_use',
        stop_sequence: null,
        usage: { input_tokens: 1, output_tokens: 1 },
        content: [
          {
            type: 'tool_use',
            id: 'tool-1',
            name: 'ExitPlanMode',
            input: { plan: '# Tool plan' },
          },
        ],
      } as any,
    }
    expect(
      await copyPlanForResume(
        makeLog({ planSlug: toolSlug, messages: [assistant as any] }),
        randomUUID() as SessionId,
      ),
    ).toBe(true)
    expect(readFileSync(join(getPlansDirectory(), `${toolSlug}.md`), 'utf8')).toBe(
      '# Tool plan',
    )
  })

  test('copyPlanForFork generates a new slug and copies the original plan file', async () => {
    const originalSlug = 'original-plan'
    setPlanSlug(sessionId, originalSlug)
    writeFileSync(join(getPlansDirectory(), `${originalSlug}.md`), '# Original plan')
    const target = randomUUID() as SessionId
    expect(await copyPlanForFork(makeLog({ planSlug: originalSlug }), target)).toBe(true)
    const newSlug = getPlanSlugCache().get(target)
    expect(newSlug).toBeTruthy()
    expect(newSlug).not.toBe(originalSlug)
    expect(readFileSync(join(getPlansDirectory(), `${newSlug}.md`), 'utf8')).toBe(
      '# Original plan',
    )
    expect(await copyPlanForFork(makeLog(), target)).toBe(false)
    expect(
      await copyPlanForFork(makeLog({ planSlug: 'absent-plan' }), target),
    ).toBe(false)
  })
})
