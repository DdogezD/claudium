import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from 'bun:test'
import { getSessionId } from '../bootstrap/state.js'
import { handleStopHooks } from './stopHooks.js'
import {
  clearGoal,
  getGoal,
  setGoal,
} from '../services/goal/goalState.js'
import * as claude from '../services/api/claude.js'
import {
  createAssistantMessage,
  createUserMessage,
} from '../utils/messages.js'
import { getEmptyToolPermissionContext } from '../Tool.js'
import type { Message } from '../types/message.js'

const originalSimple = process.env.CLAUDE_CODE_SIMPLE

beforeEach(() => {
  clearGoal()
  process.env.CLAUDE_CODE_SIMPLE = '1'
})

afterEach(() => {
  clearGoal()
  mock.restore()
  if (originalSimple === undefined) {
    delete process.env.CLAUDE_CODE_SIMPLE
  } else {
    process.env.CLAUDE_CODE_SIMPLE = originalSimple
  }
})

function createContext(options?: {
  agentId?: string
  signal?: AbortSignal
}) {
  const controller = new AbortController()
  const appState = {
    toolPermissionContext: getEmptyToolPermissionContext(),
    sessionHooks: new Map(),
  }
  const context: any = {
    abortController: controller,
    options: {
      tools: [],
      mainLoopModel: 'test-model',
      thinkingConfig: { type: 'disabled' },
      isNonInteractiveSession: true,
      agentDefinitions: { activeAgents: [], allAgents: [] },
    },
    messages: [],
    readFileState: new Map(),
    getAppState: () => appState,
    setAppState: () => {},
    setInProgressToolUseIDs: () => {},
    setHasInterruptibleToolInProgress: () => {},
    agentId: options?.agentId,
  }
  return { context, controller }
}

async function runStopHooks(params: {
  context: any
  querySource: string
  assistantText?: string
}) {
  const userMessage = createUserMessage({ content: 'Do the task' })
  const assistantMessage = createAssistantMessage({
    content: params.assistantText ?? 'Done.',
  })
  const generator = handleStopHooks(
    [userMessage],
    [assistantMessage],
    [] as any,
    {},
    {},
    params.context,
    params.querySource as any,
    false,
  )
  const yielded: Message[] = []
  while (true) {
    const next = await generator.next()
    if (next.done) {
      return { yielded, result: next.value }
    }
    yielded.push(next.value as Message)
  }
}

describe('handleStopHooks goal integration', () => {
  test('leaves Stop behavior unchanged when no goal is set', async () => {
    const modelSpy = spyOn(claude, 'queryModelWithoutStreaming')
    const { context } = createContext()
    const { yielded, result } = await runStopHooks({
      context,
      querySource: 'sdk',
    })
    expect(modelSpy).not.toHaveBeenCalled()
    expect(yielded).toEqual([])
    expect(result).toEqual({ blockingErrors: [], preventContinuation: false })
  })

  test('yields Goal met and allows stop when the check passes', async () => {
    setGoal('All tests pass')
    const modelSpy = spyOn(claude, 'queryModelWithoutStreaming').mockResolvedValue(
      createAssistantMessage({ content: '{"ok":true}' }),
    )
    const { context } = createContext()
    const { yielded, result } = await runStopHooks({
      context,
      querySource: 'sdk',
    })
    expect(modelSpy).toHaveBeenCalledTimes(1)
    expect(result).toEqual({ blockingErrors: [], preventContinuation: false })
    expect(
      yielded.some(
        m => m.type === 'system' && m.content === 'Goal met: All tests pass',
      ),
    ).toBe(true)
    expect(getGoal()?.status).toBe('completed')
  })

  test('blocks stop with goal guidance when the check fails', async () => {
    setGoal('All tests pass')
    spyOn(claude, 'queryModelWithoutStreaming').mockResolvedValue(
      createAssistantMessage({
        content: '{"ok":false,"reason":"Tests still fail"}',
      }),
    )
    const { context } = createContext()
    const { yielded, result } = await runStopHooks({
      context,
      querySource: 'sdk',
    })
    expect(result.preventContinuation).toBe(false)
    expect(result.blockingErrors).toHaveLength(1)
    expect(result.blockingErrors[0]).toBe(yielded.find(m => m.type === 'user'))
    const blocking = result.blockingErrors[0]
    expect(blocking?.type).toBe('user')
    if (blocking?.type === 'user') {
      expect(blocking.message.content).toContain(
        'Goal not met: All tests pass.',
      )
      expect(blocking.message.content).toContain('Tests still fail')
    }
    expect(getGoal()?.checks).toBe(1)
    expect(getGoal()?.continuations).toBe(1)
  })

  test('stops blocking and pauses when the turn limit is reached', async () => {
    setGoal('All tests pass', { maxChecks: 2 })
    spyOn(claude, 'queryModelWithoutStreaming').mockResolvedValue(
      createAssistantMessage({ content: '{"ok":false,"reason":"still not"}' }),
    )
    const { context } = createContext()
    const first = await runStopHooks({ context, querySource: 'sdk' })
    expect(first.result.blockingErrors).toHaveLength(1)
    const second = await runStopHooks({ context, querySource: 'sdk' })
    expect(second.result.blockingErrors).toEqual([])
    expect(
      second.yielded.some(
        m =>
          m.type === 'system' &&
          m.content ===
            'Goal paused: reached the turn limit (2 checks).',
      ),
    ).toBe(true)
    expect(getGoal()?.status).toBe('paused')
  })

  test('does not call the checker after a user abort; goal pauses so UI matches idle state', async () => {
    setGoal('All tests pass')
    const modelSpy = spyOn(claude, 'queryModelWithoutStreaming')
    const { context, controller } = createContext()
    controller.abort('user-cancel')
    const { result, yielded } = await runStopHooks({
      context,
      querySource: 'sdk',
    })
    expect(modelSpy).not.toHaveBeenCalled()
    expect(result.blockingErrors).toEqual([])
    expect(result.preventContinuation).toBe(true)
    expect(
      yielded.some(
        m =>
          m.type === 'system' && m.content.includes('Goal paused'),
      ),
    ).toBe(true)
    expect(getGoal()?.status).toBe('paused')
  })

  test('subagent stop does not run the main-session goal', async () => {
    setGoal('All tests pass')
    const modelSpy = spyOn(claude, 'queryModelWithoutStreaming')
    const { context } = createContext({ agentId: 'agent-123' })
    const { yielded, result } = await runStopHooks({
      context,
      querySource: 'agent:default',
    })
    expect(modelSpy).not.toHaveBeenCalled()
    expect(yielded).toEqual([])
    expect(result).toEqual({ blockingErrors: [], preventContinuation: false })
    expect(getGoal()?.status).toBe('active')
    expect(getGoal()?.checks).toBe(0)
  })

  test('main-session query source is required even without agentId', async () => {
    setGoal('All tests pass')
    const modelSpy = spyOn(claude, 'queryModelWithoutStreaming')
    const { context } = createContext()
    const { result } = await runStopHooks({
      context,
      querySource: 'agent:default',
    })
    expect(modelSpy).not.toHaveBeenCalled()
    expect(result).toEqual({ blockingErrors: [], preventContinuation: false })
  })

  test('uses the current session id for goal lookup', async () => {
    setGoal('Current session goal')
    spyOn(claude, 'queryModelWithoutStreaming').mockResolvedValue(
      createAssistantMessage({ content: '{"ok":true}' }),
    )
    const { context } = createContext()
    const { yielded } = await runStopHooks({ context, querySource: 'sdk' })
    expect(getSessionId()).toBeTruthy()
    expect(
      yielded.some(
        m =>
          m.type === 'system' &&
          m.content === 'Goal met: Current session goal',
      ),
    ).toBe(true)
  })
})
