import { afterEach, beforeEach, describe, expect, mock, test } from 'bun:test'
import {
  clearCommandQueue,
  dequeueEditableUserCommands,
  enqueue,
  enqueuePendingNotification,
  getCommandQueueLength,
  popAllEditable,
} from './messageQueueManager.js'

function enqueueDraft(text: string, mode: 'prompt' | 'bash' = 'prompt') {
  enqueue({ value: text, mode, submittedDraft: { text, mode, pastedContents: {} } })
}

beforeEach(() => clearCommandQueue())
afterEach(() => clearCommandQueue())

describe('dequeueEditableUserCommands', () => {
  test('atomically removes all editable user prompts including slash commands and leaves task notifications queued', () => {
    enqueueDraft('first message')
    enqueueDraft('/review')
    enqueueDraft('ls -la', 'bash')
    enqueue({ value: '/goal resume', mode: 'prompt' })
    enqueuePendingNotification({ value: 'task done', mode: 'task-notification' })
    enqueue({ value: 'subagent-only prompt', mode: 'prompt', agentId: 'agent-123' as never })

    const taken = dequeueEditableUserCommands()
    expect(taken.map(c => c.value)).toEqual(['first message', '/review', 'ls -la'])
    expect(getCommandQueueLength()).toBe(3)
  })

  test('returns an empty array without touching queue when nothing editable exists', () => {
    enqueuePendingNotification({ value: 'task done', mode: 'task-notification' })
    expect(dequeueEditableUserCommands()).toEqual([])
    expect(getCommandQueueLength()).toBe(1)
  })
})

test('popping the queue restores the original draft but leaves a generated command queued', () => {
  const text = 'Review [Pasted text #1]'
  const pastedContents = { 1: { id: 1, type: 'text' as const, content: 'expanded text' } }
  const undoHistory = mock(() => {})
  enqueue({ value: '/goal resume', mode: 'prompt' })
  enqueue({
    value: 'Review expanded text',
    mode: 'prompt',
    submittedDraft: { text, mode: 'prompt', pastedContents, undoHistory },
  })

  expect(popAllEditable('', 0)).toEqual({ text, cursorOffset: text.length, pastedContents })
  expect(getCommandQueueLength()).toBe(1)
  expect(popAllEditable('', 0)).toBeUndefined()
  expect(undoHistory).toHaveBeenCalledTimes(1)
})
