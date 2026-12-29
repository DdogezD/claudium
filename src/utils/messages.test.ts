import { describe, expect, it } from 'bun:test'
import { randomUUID, type UUID } from 'crypto'
import {
  appendMessagesUnique,
  buildMessageLookups,
  createSystemMessage,
  createUserMessage,
  deriveUUID,
  isHumanQueuedCommand,
  normalizeMessages,
  shouldShowUserMessage,
  stripSystemReminders,
} from './messages.js'
import type {
  NormalizedMessage,
  SystemFileSnapshotMessage,
  UserMessage,
} from '../types/message.js'

function makeToolResult(
  toolUseId: string,
  isError: boolean | undefined,
  type: 'user' | 'assistant' = 'user',
): NormalizedMessage {
  return {
    type,
    message: {
      role: type,
      content: [
        {
          type: 'tool_result',
          tool_use_id: toolUseId,
          is_error: isError,
        },
      ],
    },
    uuid: `uuid-${toolUseId}-${Math.random()}`,
  } as NormalizedMessage
}

function makeAssistantWithBlocks(
  blocks: Array<{ type: string; id: string; tool_use_id?: string }>,
): NormalizedMessage {
  return {
    type: 'assistant',
    message: {
      id: 'msg_1',
      role: 'assistant',
      model: 'test',
      content: blocks,
      stop_reason: 'end_turn',
      stop_sequence: null,
      usage: { input_tokens: 0, output_tokens: 0 },
    },
    uuid: 'uuid-assistant',
  } as unknown as NormalizedMessage
}

// ---------------------------------------------------------------------------
// erroredToolUseIDs: last-write-wins via Map
// ---------------------------------------------------------------------------

describe('erroredToolUseIDs last-write-wins', () => {
  it('clears error when success follows error for the same tool_use_id', () => {
    const messages: NormalizedMessage[] = [
      makeToolResult('x1', true),
      makeToolResult('x1', undefined),
    ]
    const lookups = buildMessageLookups(messages, [])
    expect(lookups.erroredToolUseIDs.has('x1')).toBe(false)
  })

  it('marks error when error follows success for the same tool_use_id', () => {
    const messages: NormalizedMessage[] = [
      makeToolResult('x1', undefined),
      makeToolResult('x1', true),
    ]
    const lookups = buildMessageLookups(messages, [])
    expect(lookups.erroredToolUseIDs.has('x1')).toBe(true)
  })

  it('marks error when is_error is true and no subsequent result', () => {
    const messages: NormalizedMessage[] = [
      makeToolResult('x1', true),
    ]
    const lookups = buildMessageLookups(messages, [])
    expect(lookups.erroredToolUseIDs.has('x1')).toBe(true)
  })

  it('does not mark error when is_error is omitted', () => {
    const messages: NormalizedMessage[] = [
      makeToolResult('x1', undefined),
    ]
    const lookups = buildMessageLookups(messages, [])
    expect(lookups.erroredToolUseIDs.has('x1')).toBe(false)
  })

  it('marks orphan server_tool_use as errored when not the last message', () => {
    const orphanAssistant = makeAssistantWithBlocks([
      { type: 'server_tool_use', id: 's1' },
    ])
    const messages: NormalizedMessage[] = [
      orphanAssistant,
      makeToolResult('x1', undefined),
    ]
    const lookups = buildMessageLookups(messages, [])
    expect(lookups.erroredToolUseIDs.has('s1')).toBe(true)
  })

  it('does not mark server_tool_use as errored when result exists', () => {
    const assistantWithResult = makeAssistantWithBlocks([
      { type: 'server_tool_use', id: 's1' },
      { type: 'web_search_tool_result', id: 'r1', tool_use_id: 's1' },
    ])
    const messages: NormalizedMessage[] = [
      assistantWithResult,
      makeToolResult('x1', undefined),
    ]
    const lookups = buildMessageLookups(messages, [])
    expect(lookups.resolvedToolUseIDs.has('s1')).toBe(true)
    expect(lookups.erroredToolUseIDs.has('s1')).toBe(false)
  })

  it('mixed: success clears error, error clears success in order', () => {
    const messages: NormalizedMessage[] = [
      makeToolResult('a', true),
      makeToolResult('a', undefined),
      makeToolResult('b', undefined),
      makeToolResult('b', true),
    ]
    const lookups = buildMessageLookups(messages, [])
    expect(lookups.erroredToolUseIDs.has('a')).toBe(false)
    expect(lookups.erroredToolUseIDs.has('b')).toBe(true)
  })
})

// ---------------------------------------------------------------------------
// toolUseResult.interrupted → erroredToolUseIDs for title dot (not is_error)
// ---------------------------------------------------------------------------

describe('toolUseResult interrupted marking', () => {
  function makeInterruptedUser(
    toolUseId: string,
    isError: boolean | undefined,
    interrupted: boolean,
    terminationReason: string,
  ): NormalizedMessage {
    return {
      type: 'user',
      message: {
        role: 'user',
        content: [
          {
            type: 'tool_result',
            tool_use_id: toolUseId,
            is_error: isError,
          },
        ],
      },
      uuid: `uuid-${toolUseId}`,
      toolUseResult: {
        interrupted,
        terminationReason,
      },
    } as unknown as NormalizedMessage
  }

  it('marks interrupted advisor as errored (title dot red)', () => {
    const messages: NormalizedMessage[] = [
      makeInterruptedUser('advisor-1', undefined, true, 'aborted_streaming'),
    ]
    const lookups = buildMessageLookups(messages, [])
    expect(lookups.erroredToolUseIDs.has('advisor-1')).toBe(true)
  })

  it('does not mark completed advisor as errored', () => {
    const messages: NormalizedMessage[] = [
      makeInterruptedUser('advisor-1', undefined, true, 'completed'),
    ]
    const lookups = buildMessageLookups(messages, [])
    expect(lookups.erroredToolUseIDs.has('advisor-1')).toBe(false)
  })

  it('success after interrupted clears the error (last-write-wins)', () => {
    const messages: NormalizedMessage[] = [
      makeInterruptedUser('x', undefined, true, 'aborted_streaming'),
      makeToolResult('x', undefined),
    ]
    const lookups = buildMessageLookups(messages, [])
    expect(lookups.erroredToolUseIDs.has('x')).toBe(false)
  })

  it('does not mark non-interrupted as errored', () => {
    const messages: NormalizedMessage[] = [
      makeInterruptedUser('advisor-1', undefined, false, 'completed'),
    ]
    const lookups = buildMessageLookups(messages, [])
    expect(lookups.erroredToolUseIDs.has('advisor-1')).toBe(false)
  })
})

// ---------------------------------------------------------------------------
// appendMessagesUnique: fullscreen compaction re-yields messagesToKeep
// ---------------------------------------------------------------------------

describe('appendMessagesUnique', () => {
  it('appends non-duplicate messages at the end', () => {
    const existing = [{ uuid: 'a' }, { uuid: 'b' }]
    const incoming = [{ uuid: 'c' }]
    expect(appendMessagesUnique(existing, incoming)).toEqual([
      { uuid: 'a' },
      { uuid: 'b' },
      { uuid: 'c' },
    ])
  })

  it('moves messages whose UUID already exists to the tail once', () => {
    const existing = [{ uuid: 'a' }, { uuid: 'b' }, { uuid: 'c' }]
    const incoming = [{ uuid: 'b' }, { uuid: 'd' }]
    expect(appendMessagesUnique(existing, incoming)).toEqual([
      { uuid: 'a' },
      { uuid: 'c' },
      { uuid: 'b' },
      { uuid: 'd' },
    ])
  })

  it('keeps the last duplicate within the incoming batch', () => {
    const existing = [{ uuid: 'a', version: 0 }]
    const incoming = [{ uuid: 'b', version: 1 }, { uuid: 'b', version: 2 }]
    expect(appendMessagesUnique(existing, incoming)).toEqual([
      { uuid: 'a', version: 0 },
      { uuid: 'b', version: 2 },
    ])
  })
})

// ---------------------------------------------------------------------------
// createUserMessage / normalizeMessages preserve UserMessage fields
// ---------------------------------------------------------------------------

describe('createUserMessage', () => {
  it('forwards sourceToolUseID, permissionMode, planContent and origin', () => {
    const msg = createUserMessage({
      content: 'hi',
      sourceToolUseID: 'toolu_1',
      permissionMode: 'plan',
      planContent: '1. do X',
      origin: { kind: 'channel', server: 'srv' },
    })
    expect(msg.sourceToolUseID).toBe('toolu_1')
    expect(msg.permissionMode).toBe('plan')
    expect(msg.planContent).toBe('1. do X')
    expect(msg.origin).toEqual({ kind: 'channel', server: 'srv' })
  })
})

describe('normalizeMessages preserves user fields when splitting blocks', () => {
  it('keeps every UserMessage field on each split block', () => {
    const sourceUUID = randomUUID()
    const base = createUserMessage({
      content: [
        { type: 'text', text: 'first' },
        { type: 'text', text: 'second' },
      ],
      isMeta: true,
      isVisibleInTranscriptOnly: true,
      isVirtual: true,
      isCompactSummary: true,
      summarizeMetadata: {
        messagesSummarized: 3,
        userContext: 'ctx',
        direction: 'up_to',
      },
      toolUseResult: { ok: true },
      mcpMeta: {
        _meta: { a: 1 },
        structuredContent: { b: 2 },
      },
      sourceToolAssistantUUID: sourceUUID,
      sourceToolUseID: 'toolu_9',
      permissionMode: 'acceptEdits',
      planContent: 'the plan',
      origin: { kind: 'coordinator' },
      uuid: randomUUID(),
      timestamp: '2026-01-01T00:00:00.000Z',
    })
    const normalized = normalizeMessages([base])
    expect(normalized).toHaveLength(2)
    for (const m of normalized) {
      expect(m.type).toBe('user')
      if (m.type !== 'user') continue
      expect(m.isMeta).toBe(true)
      expect(m.isVisibleInTranscriptOnly).toBe(true)
      expect(m.isVirtual).toBe(true)
      expect(m.isCompactSummary).toBe(true)
      expect(m.summarizeMetadata).toEqual({
        messagesSummarized: 3,
        userContext: 'ctx',
        direction: 'up_to',
      })
      expect(m.toolUseResult).toEqual({ ok: true })
      expect(m.mcpMeta).toEqual({
        _meta: { a: 1 },
        structuredContent: { b: 2 },
      })
      expect(m.sourceToolAssistantUUID).toBe(sourceUUID)
      expect(m.sourceToolUseID).toBe('toolu_9')
      expect(m.permissionMode).toBe('acceptEdits')
      expect(m.planContent).toBe('the plan')
      expect(m.origin).toEqual({ kind: 'coordinator' })
      expect(m.timestamp).toBe('2026-01-01T00:00:00.000Z')
    }
    // A multi-block user message starts a new chain: uuids are derived.
    expect(normalized[0]!.uuid).toBe(deriveUUID(base.uuid as UUID, 0))
    expect(normalized[1]!.uuid).toBe(deriveUUID(base.uuid as UUID, 1))
  })

  it('assigns imagePasteIds per image block by image index', () => {
    const msg: UserMessage = {
      ...createUserMessage({ content: '', uuid: randomUUID() }),
      message: {
        role: 'user',
        content: [
          { type: 'text', text: 'look' },
          {
            type: 'image',
            source: {
              type: 'base64',
              media_type: 'image/png',
              data: 'AAA',
            },
          },
          {
            type: 'image',
            source: {
              type: 'base64',
              media_type: 'image/png',
              data: 'BBB',
            },
          },
        ],
      },
      imagePasteIds: [10, 20],
    }
    const normalized = normalizeMessages([msg])
    expect(normalized).toHaveLength(3)
    const imageMsgs = normalized.filter(
      (m, i) => i > 0,
    ) as Array<{ imagePasteIds?: number[] }>
    expect(imageMsgs[0]!.imagePasteIds).toEqual([10])
    expect(imageMsgs[1]!.imagePasteIds).toEqual([20])
    const textMsg = normalized[0] as { imagePasteIds?: number[] }
    expect(textMsg.imagePasteIds).toBeUndefined()
  })
})

// ---------------------------------------------------------------------------
// stripSystemReminders / isHumanQueuedCommand
// ---------------------------------------------------------------------------

describe('stripSystemReminders', () => {
  it('strips leading reminder blocks and keeps the prompt', () => {
    const text =
      '<system-reminder>one</system-reminder>\n<system-reminder>two</system-reminder>\nhello'
    expect(stripSystemReminders(text)).toBe('hello')
  })

  it('preserves an unclosed leading reminder', () => {
    const text = '<system-reminder>unclosed\nhello'
    expect(stripSystemReminders(text)).toBe(text)
  })

  it('keeps reminders in the middle of a message', () => {
    const text = 'before\n<system-reminder>mid</system-reminder>'
    expect(stripSystemReminders(text)).toBe(text)
  })
})

describe('isHumanQueuedCommand', () => {
  it('accepts prompt-mode attachments with no origin and not meta', () => {
    expect(isHumanQueuedCommand({ commandMode: 'prompt' })).toBe(true)
  })

  it('rejects task notifications, coordinator/channel origins and meta', () => {
    expect(isHumanQueuedCommand({ commandMode: 'task-notification' })).toBe(
      false,
    )
    expect(
      isHumanQueuedCommand({
        commandMode: 'prompt',
        origin: { kind: 'coordinator' },
      }),
    ).toBe(false)
    expect(
      isHumanQueuedCommand({
        commandMode: 'prompt',
        origin: { kind: 'channel', server: 'srv' },
      }),
    ).toBe(false)
    expect(isHumanQueuedCommand({ commandMode: 'prompt', isMeta: true })).toBe(
      false,
    )
    expect(isHumanQueuedCommand({})).toBe(false)
  })
})

// ---------------------------------------------------------------------------
// shouldShowUserMessage: system isMeta + transcript-only behavior
// ---------------------------------------------------------------------------

describe('shouldShowUserMessage', () => {
  it('hides meta system messages such as file snapshots', () => {
    const snapshot: SystemFileSnapshotMessage = {
      type: 'system',
      subtype: 'file_snapshot',
      uuid: randomUUID(),
      timestamp: new Date().toISOString(),
      content: 'snapshot',
      level: 'info',
      isMeta: true,
      snapshotFiles: [],
    }
    expect(shouldShowUserMessage(snapshot, false)).toBe(false)
    expect(shouldShowUserMessage(snapshot, true)).toBe(false)
  })

  it('shows plain system messages', () => {
    const info = createSystemMessage('hello', 'warning')
    expect(shouldShowUserMessage(info, false)).toBe(true)
  })

  it('hides meta user messages but respects transcript-only visibility', () => {
    const meta = normalizeMessages([
      createUserMessage({ content: 'meta', isMeta: true }),
    ])[0]!
    expect(shouldShowUserMessage(meta, false)).toBe(false)
    expect(shouldShowUserMessage(meta, true)).toBe(false)

    const transcriptOnly = normalizeMessages([
      createUserMessage({ content: 'summary', isVisibleInTranscriptOnly: true }),
    ])[0]!
    expect(shouldShowUserMessage(transcriptOnly, false)).toBe(false)
    expect(shouldShowUserMessage(transcriptOnly, true)).toBe(true)
  })
})
