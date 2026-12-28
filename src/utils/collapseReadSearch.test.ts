import { describe, expect, test } from 'bun:test'
import type { Tools } from '../Tool.js'
import type {
  CollapsedReadSearchGroup,
  Message,
  RenderableMessage,
} from '../types/message.js'
import {
  createAssistantMessage,
  createCompactBoundaryMessage,
  createMicrocompactBoundaryMessage,
  createUserMessage,
  createUserInterruptionMessage,
  normalizeMessages,
  reorderMessagesInUI,
} from './messages.js'
import { createAttachmentMessage } from './attachments.js'
import { applyGrouping } from './groupToolUses.js'
import {
  collapseReadSearchGroups,
  getSearchReadSummaryText,
  isVisibleCompactionBoundary,
  isVisibleUserPrompt,
} from './collapseReadSearch.js'

const tools = [
  {
    name: 'Grep',
    isSearchOrReadCommand: () => ({ isSearch: true, isRead: false }),
  },
] as unknown as Tools

let nextId = 0
function grepUse(pattern: string): Message {
  const id = `toolu_${++nextId}`
  return createAssistantMessage({
    content: [
      {
        type: 'tool_use',
        id,
        name: 'Grep',
        input: { pattern },
      } as never,
    ],
  })
}

function grepResult(toolUseId: string): Message {
  return createUserMessage({
    content: [
      {
        type: 'tool_result',
        tool_use_id: toolUseId,
        content: 'match',
      },
    ],
  })
}

function grepPair(pattern: string): Message[] {
  const use = grepUse(pattern)
  const content = (use as ReturnType<typeof createAssistantMessage>).message
    .content[0] as { id: string }
  return [use, grepResult(content.id)]
}

function queuedPrompt(
  prompt: string | Array<{ type: 'text'; text: string }>,
  extra: {
    commandMode?: string
    origin?: { kind: string }
    isMeta?: boolean
  } = {},
): Message {
  return createAttachmentMessage({
    type: 'queued_command',
    prompt: prompt as never,
    commandMode: 'prompt',
    ...extra,
  } as never)
}

function run(messages: Message[], verbose = false): RenderableMessage[] {
  const normalized = normalizeMessages(messages).filter(
    m => m.type !== 'progress',
  )
  const ordered = reorderMessagesInUI(normalized as never, [])
  const { messages: grouped } = applyGroupingFrom(ordered as never, verbose)
  return collapseReadSearchGroups(grouped, tools, verbose)
}

// Local wrapper keeps the grouping step identical to Messages.tsx.
function applyGroupingFrom(messages: never[], verbose: boolean) {
  return applyGrouping(messages, tools, verbose)
}

function groups(result: RenderableMessage[]): CollapsedReadSearchGroup[] {
  return result.filter(
    (m): m is CollapsedReadSearchGroup => m.type === 'collapsed_read_search',
  )
}

describe('isVisibleUserPrompt', () => {
  test('human queued prompt attachment is visible', () => {
    expect(isVisibleUserPrompt(queuedPrompt('stop here') as never)).toBe(true)
  })

  test('system/agent queues are not visible prompts', () => {
    expect(
      isVisibleUserPrompt(
        queuedPrompt('task done', { commandMode: 'task-notification' }) as never,
      ),
    ).toBe(false)
    expect(
      isVisibleUserPrompt(
        queuedPrompt('from coordinator', {
          origin: { kind: 'coordinator' },
          isMeta: true,
        }) as never,
      ),
    ).toBe(false)
    expect(
      isVisibleUserPrompt(queuedPrompt('meta prompt', { isMeta: true }) as never),
    ).toBe(false)
  })

  test('plain user text is a visible prompt, tool results are not', () => {
    const text = normalizeMessages([
      createUserMessage({ content: 'please refocus' }),
    ])[0]!
    expect(isVisibleUserPrompt(text as never)).toBe(true)
    const toolResult = normalizeMessages([grepResult('toolu_x')])[0]!
    expect(isVisibleUserPrompt(toolResult as never)).toBe(false)
    const meta = normalizeMessages([
      createUserMessage({ content: 'hidden', isMeta: true }),
    ])[0]!
    expect(isVisibleUserPrompt(meta as never)).toBe(false)
  })
})

describe('collapseReadSearchGroups at human prompts', () => {
  test('queued_command prompt attachment splits groups and stays visible', () => {
    const messages = [
      ...grepPair('alpha'),
      queuedPrompt('now check beta'),
      ...grepPair('beta'),
    ]
    const result = run(messages)
    expect(result).toHaveLength(3)

    const first = result[0]!
    expect(first.type).toBe('collapsed_read_search')
    if (first.type !== 'collapsed_read_search') throw new Error('expected group')
    expect(first.searchCount).toBe(1)
    expect(first.messages).toHaveLength(2)
    expect(
      getSearchReadSummaryText(
        first.searchCount,
        first.readCount,
        false,
        0,
        undefined,
        first.listCount,
      ),
    ).toBe('Searched for 1 pattern')

    const prompt = result[1]!
    expect(prompt.type).toBe('attachment')
    if (prompt.type !== 'attachment') throw new Error('expected prompt')
    expect(prompt.attachment.type).toBe('queued_command')

    const second = result[2]!
    expect(second.type).toBe('collapsed_read_search')
    if (second.type !== 'collapsed_read_search')
      throw new Error('expected group')
    expect(second.searchCount).toBe(1)
    expect(second.messages).toHaveLength(2)
    expect(second.uuid).not.toBe(first.uuid)
    // The first group's tool call must not leak into the second group.
    expect(second.messages).not.toContain(first.messages[0]!)
  })

  test('array-content queued prompt splits groups too', () => {
    const messages = [
      ...grepPair('alpha'),
      queuedPrompt([{ type: 'text', text: 'check beta' }]),
      ...grepPair('beta'),
    ]
    const result = run(messages)
    expect(groups(result)).toHaveLength(2)
    expect(groups(result)[0]!.searchCount).toBe(1)
    expect(groups(result)[1]!.searchCount).toBe(1)
    expect(result[1]!.type).toBe('attachment')
  })

  test('type: user text prompt mid-stream splits groups', () => {
    const messages = [
      ...grepPair('alpha'),
      createUserMessage({ content: 'please stop searching alpha' }),
      ...grepPair('beta'),
    ]
    const result = run(messages)
    expect(groups(result)).toHaveLength(2)
    expect(result[1]!.type).toBe('user')
    expect(groups(result)[0]!.searchCount).toBe(1)
    expect(groups(result)[1]!.searchCount).toBe(1)
  })

  test('interrupt message breaks the group', () => {
    const messages = [
      ...grepPair('alpha'),
      createUserInterruptionMessage({}),
      ...grepPair('beta'),
    ]
    const result = run(messages)
    expect(groups(result)).toHaveLength(2)
    const interrupt = result[1]!
    expect(interrupt.type).toBe('user')
    if (interrupt.type === 'user') {
      const block = interrupt.message.content[0]
      expect(block?.type === 'text' ? block.text : '').toBe(
        '[Request interrupted by user]',
      )
    }
  })

  test('task-notification and system queued commands do not split groups', () => {
    const messages = [
      ...grepPair('alpha'),
      queuedPrompt('background task finished', {
        commandMode: 'task-notification',
      }),
      queuedPrompt('coordinator note', {
        commandMode: 'prompt',
        origin: { kind: 'task-notification' } as never,
      }),
      queuedPrompt('agent meta note', { isMeta: true }),
      ...grepPair('beta'),
    ]
    const result = run(messages)
    const g = groups(result)
    expect(g).toHaveLength(1)
    expect(g[0]!.searchCount).toBe(2)
    expect(g[0]!.messages).toHaveLength(4)
  })

  test('assistant text breaker behavior is unchanged', () => {
    const messages = [
      ...grepPair('alpha'),
      createAssistantMessage({ content: 'Found it.' }),
      ...grepPair('beta'),
    ]
    const result = run(messages)
    expect(groups(result)).toHaveLength(2)
    expect(result[1]!.type).toBe('assistant')
  })

  test('verbose mode also flushes at human queued prompts', () => {
    const messages = [
      ...grepPair('alpha'),
      queuedPrompt('now check beta'),
      ...grepPair('beta'),
    ]
    const result = run(messages, true)
    expect(groups(result)).toHaveLength(2)
    expect(result[1]!.type).toBe('attachment')
    expect(groups(result)[0]!.searchCount).toBe(1)
  })
})

describe('isVisibleCompactionBoundary', () => {
  test('visible compact boundaries break groups, hidden ones do not', () => {
    expect(
      isVisibleCompactionBoundary(
        createCompactBoundaryMessage('auto', 1000) as never,
      ),
    ).toBe(true)
    expect(
      isVisibleCompactionBoundary(
        createMicrocompactBoundaryMessage('auto', 1000, 100, [], []) as never,
      ),
    ).toBe(false)
    expect(isVisibleCompactionBoundary(grepUse('alpha') as never)).toBe(false)
  })
})

describe('collapseReadSearchGroups at compaction boundaries', () => {
  test('visible compaction boundary splits groups and stays at its position', () => {
    const boundary = createCompactBoundaryMessage('auto', 1000)
    const messages = [...grepPair('alpha'), boundary, ...grepPair('beta')]
    const result = run(messages)
    expect(result).toHaveLength(3)
    const first = result[0]!
    expect(first.type).toBe('collapsed_read_search')
    if (first.type !== 'collapsed_read_search') throw new Error('expected group')
    expect(first.searchCount).toBe(1)
    expect(first.messages).toHaveLength(2)
    const middle = result[1]!
    expect(middle.type).toBe('system')
    if (middle.type === 'system') expect(middle.subtype).toBe('compact_boundary')
    expect(middle.uuid).toBe(boundary.uuid)
    const last = result[2]!
    expect(last.type).toBe('collapsed_read_search')
    if (last.type !== 'collapsed_read_search') throw new Error('expected group')
    expect(last.searchCount).toBe(1)
    expect(last.messages).toHaveLength(2)
    expect(last.uuid).not.toBe(first.uuid)
  })

  test('hidden microcompact boundary does not split the group', () => {
    const messages = [
      ...grepPair('alpha'),
      createMicrocompactBoundaryMessage('auto', 1000, 100, [], []),
      ...grepPair('beta'),
    ]
    const result = run(messages)
    const g = groups(result)
    expect(g).toHaveLength(1)
    expect(g[0]!.searchCount).toBe(2)
    expect(g[0]!.messages).toHaveLength(4)
  })

  test('verbose mode also flushes at a compaction boundary', () => {
    const messages = [
      ...grepPair('alpha'),
      createCompactBoundaryMessage('auto', 1000),
      ...grepPair('beta'),
    ]
    const result = run(messages, true)
    expect(groups(result)).toHaveLength(2)
    expect(result[1]!.type).toBe('system')
    expect(groups(result)[0]!.searchCount).toBe(1)
  })
})
