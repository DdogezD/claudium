import {
  afterEach,
  describe,
  expect,
  mock,
  spyOn,
  test,
} from 'bun:test'
import type { ToolUseContext } from '../../Tool.js'
import { createUserMessage } from '../../utils/messages.js'
import * as hooksModule from '../../utils/hooks.js'
import * as messagesModule from '../../utils/messages.js'
import * as forkedAgentModule from '../../utils/forkedAgent.js'
import * as claudeModule from '../api/claude.js'
import {
  CompactBlockedByHookError,
  compactConversation,
  ERROR_MESSAGE_COMPACT_BLOCKED_BY_HOOK,
  isCompactBlockedByHookError,
  partialCompactConversation,
} from './compact.js'

afterEach(() => {
  mock.restore()
})

function makeMessages() {
  return [
    createUserMessage({ content: 'first message' }),
    createUserMessage({ content: 'second message' }),
  ]
}

function makeContext() {
  const notifications: Array<Record<string, unknown>> = []
  const progress: Array<Record<string, unknown>> = []
  const setSDKStatus = mock(() => {})
  const setStreamMode = mock(() => {})
  const setResponseLength = mock(() => {})
  const context = {
    abortController: new AbortController(),
    getAppState: () => ({}),
    options: {
      tools: [],
      mainLoopModel: 'test-model',
      agentDefinitions: { activeAgents: [], allAgents: [] },
    },
    addNotification: (notif: Record<string, unknown>) => {
      notifications.push(notif)
    },
    onCompactProgress: (event: Record<string, unknown>) => {
      progress.push(event)
    },
    setSDKStatus,
    setStreamMode,
    setResponseLength,
  } as unknown as ToolUseContext
  return {
    context,
    notifications,
    progress,
    setSDKStatus,
    setStreamMode,
    setResponseLength,
  }
}

describe('compactConversation blocked by PreCompact hook', () => {
  test('throws a typed error with the hook reason and does not summarize', async () => {
    spyOn(hooksModule, 'executePreCompactHooks').mockResolvedValue({
      blocked: true,
      blockedReason: 'PreCompact [cmd]: stop here',
    })
    const showPostCompact = spyOn(
      hooksModule,
      'executePostCompactHooks',
    ).mockResolvedValue({})
    const forkedAgent = spyOn(forkedAgentModule, 'runForkedAgent')
    const createBoundary = spyOn(messagesModule, 'createCompactBoundaryMessage')

    const { context, notifications, progress, setSDKStatus } = makeContext()

    let caught: unknown
    try {
      await compactConversation(
        makeMessages(),
        context,
        {} as never,
        true,
        undefined,
        false,
      )
    } catch (error) {
      caught = error
    }

    expect(caught).toBeInstanceOf(CompactBlockedByHookError)
    expect(isCompactBlockedByHookError(caught)).toBe(true)
    const blockedError = caught as CompactBlockedByHookError
    expect(blockedError.blockedReason).toBe(
      'PreCompact [cmd]: stop here',
    )
    expect(blockedError.message).toContain(ERROR_MESSAGE_COMPACT_BLOCKED_BY_HOOK)
    expect(blockedError.message).toContain('PreCompact [cmd]: stop here')

    expect(forkedAgent).not.toHaveBeenCalled()
    expect(showPostCompact).not.toHaveBeenCalled()
    expect(createBoundary).not.toHaveBeenCalled()
    expect(
      progress.some(event => event.type === 'compact_start'),
    ).toBe(false)
    expect(
      progress.some(event => event.type === 'hooks_start' && event.hookType === 'post_compact'),
    ).toBe(false)
    expect(setSDKStatus).toHaveBeenCalledWith('compacting')
    expect(setSDKStatus).toHaveBeenCalledWith(null)

    expect(notifications).toHaveLength(1)
    expect(notifications[0]?.key).toBe('error-compacting-conversation')
    expect(notifications[0]?.text).toContain('PreCompact [cmd]: stop here')
    expect(notifications[0]?.priority).toBe('immediate')
    expect(notifications[0]?.color).toBe('error')
  })

  test('surfaces notification for auto-compact blocked by hook', async () => {
    spyOn(hooksModule, 'executePreCompactHooks').mockResolvedValue({
      blocked: true,
      blockedReason: 'auto block',
    })
    const { context, notifications } = makeContext()

    await expect(
      compactConversation(
        makeMessages(),
        context,
        {} as never,
        true,
        undefined,
        true,
      ),
    ).rejects.toBeInstanceOf(CompactBlockedByHookError)

    expect(notifications).toHaveLength(1)
    expect(notifications[0]?.text).toContain('auto block')
  })

  test('blocked result without reason still yields clear message', async () => {
    spyOn(hooksModule, 'executePreCompactHooks').mockResolvedValue({
      blocked: true,
    })
    const { context, notifications } = makeContext()

    let caught: unknown
    try {
      await compactConversation(
        makeMessages(),
        context,
        {} as never,
        true,
      )
    } catch (error) {
      caught = error
    }

    expect(caught).toBeInstanceOf(CompactBlockedByHookError)
    expect((caught as CompactBlockedByHookError).message).toBe(
      ERROR_MESSAGE_COMPACT_BLOCKED_BY_HOOK,
    )
    expect(notifications[0]?.text).toBe(ERROR_MESSAGE_COMPACT_BLOCKED_BY_HOOK)
  })

  test('non-blocked PreCompact result proceeds into compaction', async () => {
    spyOn(hooksModule, 'executePreCompactHooks').mockResolvedValue({
      blocked: false,
      newCustomInstructions: 'extra',
    })
    const forkedAgent = spyOn(forkedAgentModule, 'runForkedAgent')
    // Make the summary path fail immediately so we only assert that the code
    // progressed past the hook gate into the summary attempt.
    forkedAgent.mockRejectedValue(new Error('summary-attempted'))
    // Block the streaming fallback too: when the fork rejects, compact falls
    // through to queryModelWithStreaming, which goes through withStreamingVCR
    // and would record a synthetic fixture to fixtures/ on cache miss.
    spyOn(claudeModule, 'queryModelWithStreaming').mockReturnValue(
      (async function* () {
        throw new Error('summary-attempted')
      })() as never,
    )
    const { context } = makeContext()

    let caught: unknown
    try {
      await compactConversation(makeMessages(), context, {} as never, true)
    } catch (error) {
      caught = error
    }
    expect(isCompactBlockedByHookError(caught)).toBe(false)
    expect(forkedAgent).toHaveBeenCalled()
  })
})

describe('partialCompactConversation blocked by PreCompact hook', () => {
  test('throws a typed error and does not summarize or write a boundary', async () => {
    spyOn(hooksModule, 'executePreCompactHooks').mockResolvedValue({
      blocked: true,
      blockedReason: 'partial stop',
    })
    const showPostCompact = spyOn(
      hooksModule,
      'executePostCompactHooks',
    ).mockResolvedValue({})
    const forkedAgent = spyOn(forkedAgentModule, 'runForkedAgent')
    const createBoundary = spyOn(messagesModule, 'createCompactBoundaryMessage')

    const { context, notifications, progress } = makeContext()

    let caught: unknown
    try {
      await partialCompactConversation(
        makeMessages(),
        1,
        context,
        {} as never,
      )
    } catch (error) {
      caught = error
    }

    expect(caught).toBeInstanceOf(CompactBlockedByHookError)
    expect((caught as CompactBlockedByHookError).blockedReason).toBe(
      'partial stop',
    )
    expect(forkedAgent).not.toHaveBeenCalled()
    expect(showPostCompact).not.toHaveBeenCalled()
    expect(createBoundary).not.toHaveBeenCalled()
    expect(progress.some(event => event.type === 'compact_start')).toBe(false)
    expect(notifications).toHaveLength(1)
    expect(notifications[0]?.text).toContain('partial stop')
  })
})
