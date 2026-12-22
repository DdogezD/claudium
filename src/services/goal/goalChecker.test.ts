import { afterEach, describe, expect, mock, spyOn, test } from 'bun:test'
import { createAssistantMessage, createUserMessage } from '../../utils/messages.js'
import type { Message } from '../../types/message.js'
import {
  buildGoalCheckPrompt,
  checkGoalCompletion,
  isGoalEligibleQuery,
  pauseGoalOnAbort,
  runGoalStopCheck,
  type GoalChecker,
} from './goalChecker.js'
import {
  clearGoal,
  completeGoal,
  getGoal,
  setGoal,
} from './goalState.js'
import * as claude from '../api/claude.js'

const SESSION = 'goal-checker-test-session'

afterEach(() => {
  clearGoal(SESSION)
  clearGoal()
  mock.restore()
})

function assistantMessages(text = 'Done.'): Message[] {
  return [createUserMessage({ content: 'Please do the task' }), createAssistantMessage({ content: text })]
}

describe('goal check prompt', () => {
  test('includes the condition and recent conversation', () => {
    const prompt = buildGoalCheckPrompt('All tests pass', assistantMessages('Ran the tests and they pass.'))
    expect(prompt).toContain('All tests pass')
    expect(prompt).toContain('User: Please do the task')
    expect(prompt).toContain('Assistant: Ran the tests and they pass.')
  })

  test('caps the transcript to the recent window', () => {
    const messages: Message[] = Array.from({ length: 30 }, (_, i) =>
      createUserMessage({ content: `message-${i}` }),
    )
    const prompt = buildGoalCheckPrompt('done', messages)
    expect(prompt).not.toContain('message-0')
    expect(prompt).toContain('message-29')
  })
})

describe('checkGoalCompletion', () => {
  test('parses a met verdict from the small model', async () => {
    const spy = spyOn(claude, 'queryModelWithoutStreaming').mockResolvedValue(
      createAssistantMessage({ content: '{"ok":true}' }),
    )
    const result = await checkGoalCompletion({
      condition: 'All tests pass',
      messages: assistantMessages(),
    })
    expect(result).toEqual({ ok: true })
    expect(spy).toHaveBeenCalledTimes(1)
    const args = (spy.mock.calls[0] as any[])[0]
    expect(args.options.querySource).toBe('goal_check')
    expect(args.tools).toEqual([])
  })

  test('parses an unmet verdict with reason', async () => {
    spyOn(claude, 'queryModelWithoutStreaming').mockResolvedValue(
      createAssistantMessage({
        content: '{"ok":false,"reason":"Tests fail"}',
      }),
    )
    const result = await checkGoalCompletion({
      condition: 'All tests pass',
      messages: assistantMessages(),
    })
    expect(result).toEqual({ ok: false, reason: 'Tests fail' })
  })

  test('reports invalid JSON as an error without throwing', async () => {
    spyOn(claude, 'queryModelWithoutStreaming').mockResolvedValue(
      createAssistantMessage({ content: 'not json' }),
    )
    const result = await checkGoalCompletion({
      condition: 'All tests pass',
      messages: assistantMessages(),
    })
    expect(result.ok).toBe(false)
    expect(result.error).toContain('invalid response')
  })

  test('returns aborted immediately when signal is already aborted', async () => {
    const spy = spyOn(claude, 'queryModelWithoutStreaming').mockResolvedValue(
      createAssistantMessage({ content: '{"ok":true}' }),
    )
    const controller = new AbortController()
    controller.abort('user-cancel')
    const result = await checkGoalCompletion({
      condition: 'All tests pass',
      messages: assistantMessages(),
      signal: controller.signal,
    })
    expect(result.aborted).toBe(true)
    expect(spy).not.toHaveBeenCalled()
  })
})

describe('runGoalStopCheck', () => {
  test('does nothing when no goal is set', async () => {
    const checker = mock(async () => ({ ok: false }))
    const outcome = await runGoalStopCheck({
      messages: assistantMessages(),
      sessionId: SESSION,
      checker,
    })
    expect(outcome.systemMessages).toEqual([])
    expect(outcome.blockingMessage).toBeUndefined()
    expect(checker).not.toHaveBeenCalled()
  })

  test('marks the goal completed when met and does not block', async () => {
    setGoal('All tests pass', { sessionId: SESSION })
    const outcome = await runGoalStopCheck({
      messages: assistantMessages(),
      sessionId: SESSION,
      checker: async () => ({ ok: true }),
    })
    expect(outcome.blockingMessage).toBeUndefined()
    expect(outcome.systemMessages.map(m => m.content)).toEqual([
      'Goal met: All tests pass',
    ])
    expect(getGoal(SESSION)?.status).toBe('completed')
  })

  test('increments checks and returns a blocking continuation when unmet', async () => {
    setGoal('All tests pass', { sessionId: SESSION })
    const outcome = await runGoalStopCheck({
      messages: assistantMessages(),
      sessionId: SESSION,
      checker: async () => ({ ok: false, reason: 'Tests fail' }),
    })
    const state = getGoal(SESSION)
    expect(state?.checks).toBe(1)
    expect(state?.continuations).toBe(1)
    expect(state?.status).toBe('active')
    expect(outcome.systemMessages).toEqual([])
    expect(outcome.blockingMessage?.type).toBe('user')
    if (outcome.blockingMessage?.type === 'user') {
      expect(outcome.blockingMessage.message.content).toContain(
        'Goal not met: All tests pass.',
      )
      expect(outcome.blockingMessage.message.content).toContain('Tests fail')
      expect(outcome.blockingMessage.message.content).toContain(
        'Continue working toward it.',
      )
      expect(outcome.blockingMessage.isMeta).toBe(true)
    }
  })

  test('pauses with a notice when the turn limit is reached', async () => {
    setGoal('All tests pass', { sessionId: SESSION, maxChecks: 2 })
    const checker = mock(async () => ({
      ok: false as const,
      reason: 'still failing',
    }))
    const result1 = await runGoalStopCheck({
      messages: assistantMessages(),
      sessionId: SESSION,
      checker,
    })
    expect(result1.blockingMessage).toBeDefined()
    expect(getGoal(SESSION)?.checks).toBe(1)
    const result2 = await runGoalStopCheck({
      messages: assistantMessages(),
      sessionId: SESSION,
      checker,
    })
    expect(result2.blockingMessage).toBeUndefined()
    expect(result2.systemMessages.map(m => m.content)).toEqual([
      'Goal paused: reached the turn limit (2 checks).',
    ])
    const state = getGoal(SESSION)
    expect(state?.status).toBe('paused')
    expect(state?.checks).toBe(2)
    // Paused goals do not trigger further checks or blocking.
    const result3 = await runGoalStopCheck({
      messages: assistantMessages(),
      sessionId: SESSION,
      checker,
    })
    expect(result3.blockingMessage).toBeUndefined()
    expect(result3.systemMessages).toEqual([])
    expect(checker).toHaveBeenCalledTimes(2)
  })

  test('does not call the checker or block after a user abort', async () => {
    setGoal('All tests pass', { sessionId: SESSION })
    const checker = mock(async (_: unknown) => ({ ok: false }))
    const controller = new AbortController()
    controller.abort('user-cancel')
    const outcome = await runGoalStopCheck({
      messages: assistantMessages(),
      signal: controller.signal,
      sessionId: SESSION,
      checker,
    })
    expect(checker).not.toHaveBeenCalled()
    expect(outcome.blockingMessage).toBeUndefined()
    expect(outcome.preventContinuation).toBe(true)
    expect(getGoal(SESSION)?.status).toBe('paused')
  })

  test('reports a check failure without blocking', async () => {
    setGoal('All tests pass', { sessionId: SESSION })
    const outcome = await runGoalStopCheck({
      messages: assistantMessages(),
      sessionId: SESSION,
      checker: async () => ({ ok: false, error: 'API down' }),
    })
    expect(outcome.blockingMessage).toBeUndefined()
    expect(outcome.systemMessages.map(m => m.content)).toEqual([
      'Goal check failed: API down',
    ])
    expect(getGoal(SESSION)?.status).toBe('active')
  })

  test('backgrounding keeps the goal active', async () => {
    setGoal('All tests pass', { sessionId: SESSION })
    const controller = new AbortController()
    controller.abort('background')
    const outcome = await runGoalStopCheck({
      messages: assistantMessages(),
      signal: controller.signal,
      sessionId: SESSION,
      checker: async () => ({ ok: true }),
    })
    expect(outcome.systemMessages).toEqual([])
    expect(outcome.blockingMessage).toBeUndefined()
    expect(getGoal(SESSION)?.status).toBe('active')
  })
})

describe('goal eligibility and abort handling', () => {
  test('main-session query sources are eligible', () => {
    expect(isGoalEligibleQuery('repl_main_thread', undefined)).toBe(true)
    expect(
      isGoalEligibleQuery('repl_main_thread:outputStyle:Explanatory', undefined),
    ).toBe(true)
    expect(isGoalEligibleQuery('sdk', undefined)).toBe(true)
  })

  test('subagents are not eligible', () => {
    expect(isGoalEligibleQuery('repl_main_thread', 'agent-1')).toBe(false)
    expect(isGoalEligibleQuery('agent:default', undefined)).toBe(false)
    expect(isGoalEligibleQuery('agent:builtin:Explore', undefined)).toBe(false)
  })

  test('pauseGoalOnAbort pauses active goals only', () => {
    setGoal('All tests pass', { sessionId: SESSION })
    const controller = new AbortController()
    controller.abort('user-cancel')
    const message = pauseGoalOnAbort({
      sessionId: SESSION,
      signal: controller.signal,
    })
    expect(message?.content).toContain('Goal paused: All tests pass')
    expect(getGoal(SESSION)?.status).toBe('paused')
  })

  test('pauseGoalOnAbort is a no-op without an aborted signal', () => {
    setGoal('All tests pass', { sessionId: SESSION })
    const controller = new AbortController()
    expect(
      pauseGoalOnAbort({ sessionId: SESSION, signal: controller.signal }),
    ).toBeUndefined()
    expect(getGoal(SESSION)?.status).toBe('active')
  })

  test('goal state is isolated per session', async () => {
    setGoal('session goal', { sessionId: SESSION })
    const otherSession = 'goal-checker-other-session'
    clearGoal(otherSession)
    const outcome = await runGoalStopCheck({
      messages: assistantMessages(),
      sessionId: otherSession,
      checker: async () => ({ ok: true }),
    })
    expect(outcome.systemMessages).toEqual([])
    expect(getGoal(otherSession)).toBeUndefined()
    expect(getGoal(SESSION)?.condition).toBe('session goal')
    clearGoal(otherSession)
  })
})
