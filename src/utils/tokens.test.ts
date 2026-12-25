import { describe, expect, test } from 'bun:test'
import type { Message } from '../types/message.js'
import { tokenCountForSubmittedContext, tokenCountWithEstimation } from './tokens.js'

// Streaming yields one AssistantMessage per content block at
// content_block_stop — all sharing message.id and carrying the message_start
// usage snapshot (stop_reason: null, output_tokens: 0). Some proxies report a
// wildly inflated input_tokens in message_start; when message_delta only
// settled the last record (or a stream was cut short), those partial siblings
// kept the inflated usage. Autocompact anchored on them and fired early.
// Both context-size helpers must ignore unsettled partial records.

function assistant(
  id: string,
  uuid: string,
  usage: Record<string, number>,
  stopReason: string | null,
): Message {
  return {
    type: 'assistant',
    uuid: uuid as Message['uuid'],
    message: {
      id,
      type: 'message',
      role: 'assistant',
      model: 'DeepSeek-Flash',
      content: [{ type: 'text', text: 'x' }],
      stop_reason: stopReason,
      stop_sequence: null,
      usage: {
        input_tokens: 0,
        output_tokens: 0,
        cache_creation_input_tokens: 0,
        cache_read_input_tokens: 0,
        ...usage,
      },
    },
  } as unknown as Message
}

function user(uuid: string, text: string): Message {
  return {
    type: 'user',
    uuid: uuid as Message['uuid'],
    message: { role: 'user', content: text },
  } as unknown as Message
}

const partialThinking = assistant(
  'resp-1',
  'u-partial',
  { input_tokens: 2_931_078, output_tokens: 0 },
  null,
)
const settledToolUse = assistant(
  'resp-1',
  'u-settled',
  {
    input_tokens: 558,
    cache_read_input_tokens: 642_432,
    output_tokens: 4430,
  },
  'tool_use',
)

const inflatedPartialAlone = [partialThinking, user('u-user', 'next question')]
const inflatedPartialWithSettled = [partialThinking, settledToolUse, user('u-user', 'next question')]

describe('context-size heuristics ignore unsettled partial assistant records', () => {
  test('tokenCountWithEstimation skips an unsettled partial and anchors on the settled sibling', () => {
    // Must anchor on the settled usage (~647k), not the inflated partial (2.9M).
    const count = tokenCountWithEstimation(inflatedPartialWithSettled)
    expect(count).toBeGreaterThan(640_000)
    expect(count).toBeLessThan(700_000)
  })

  test('tokenCountWithEstimation does not report inflated usage when only a partial remains', () => {
    // If the stream was cut before a settled record arrived, fall back to the
    // rough estimate from message content rather than the bogus 2.9M usage.
    const count = tokenCountWithEstimation(inflatedPartialAlone)
    expect(count).toBeLessThan(1000)
  })

  test('tokenCountForSubmittedContext behaves the same way', () => {
    expect(tokenCountForSubmittedContext(inflatedPartialAlone)).toBeLessThan(
      1000,
    )
    const submitted = tokenCountForSubmittedContext(inflatedPartialWithSettled)
    expect(submitted).toBeGreaterThan(640_000)
    expect(submitted).toBeLessThan(700_000)
  })

  test('settled records are still anchored normally', () => {
    const settled = assistant(
      'resp-2',
      'u-settled-only',
      { input_tokens: 1000, cache_read_input_tokens: 500_000, output_tokens: 100 },
      'end_turn',
    )
    const count = tokenCountWithEstimation([settled, user('u-next', 'hi')])
    expect(count).toBeGreaterThan(500_000)
    expect(count).toBeLessThan(510_000)
  })
})
