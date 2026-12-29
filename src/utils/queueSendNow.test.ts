import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import {
  clearCommandQueue,
  dequeueEditableUserCommands,
  enqueue,
  enqueuePendingNotification,
  getCommandQueueLength,
} from './messageQueueManager.js'

beforeEach(() => clearCommandQueue())
afterEach(() => clearCommandQueue())

describe('dequeueEditableUserCommands', () => {
  test('atomically removes all editable user prompts including slash commands and leaves task notifications queued', () => {
    enqueue({ value: 'first message', mode: 'prompt' })
    enqueue({ value: '/review', mode: 'prompt' })
    enqueue({ value: 'ls -la', mode: 'bash' })
    enqueuePendingNotification({ value: 'task done', mode: 'task-notification' })
    enqueue({ value: 'subagent-only prompt', mode: 'prompt', agentId: 'agent-123' as never })

    const taken = dequeueEditableUserCommands()
    expect(taken.map(c => c.value)).toEqual(['first message', '/review', 'ls -la'])
    // Remaining: task-notification + agent-addressed prompt
    expect(getCommandQueueLength()).toBe(2)
  })

  test('returns an empty array without touching queue when nothing editable exists', () => {
    enqueuePendingNotification({ value: 'task done', mode: 'task-notification' })
    expect(dequeueEditableUserCommands()).toEqual([])
    expect(getCommandQueueLength()).toBe(1)
  })
})
