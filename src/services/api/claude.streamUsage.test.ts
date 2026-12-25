import { expect, test } from 'bun:test'
import { queryModelWithStreaming } from './claude.js'
import { enableConfigs } from '../../utils/config.js'
import { resetUsageState } from '../../bootstrap/state.js'
import type { AssistantMessage } from '../../types/message.js'
import { asSystemPrompt } from '../../utils/systemPromptType.js'

// Streaming yields one AssistantMessage per content block at
// content_block_stop, each carrying the message_start usage snapshot
// (stop_reason: null, output_tokens: 0). Proxies can report a wildly inflated
// input_tokens at message_start; message_delta then carries the real usage.
// Every sibling record from that response must be settled with the final
// usage + stop_reason, otherwise an unsettled sibling keeps the bogus usage
// and auto-compaction anchors on it and fires early.

test('message_delta settles usage and stop_reason on every block record', async () => {
  enableConfigs()
  const previous = ['NODE_ENV', 'ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN'].map(
    key => [key, process.env[key]] as const,
  )
  const previousMacro = (globalThis as any).MACRO
  ;(globalThis as any).MACRO = {
    VERSION: '0.0.0-test',
    PACKAGE_URL: 'fixture',
    BUILD_TIME: 'fixture',
  }
  process.env.NODE_ENV = 'development'
  process.env.ANTHROPIC_API_KEY = 'fixture-only-key'
  process.env.ANTHROPIC_AUTH_TOKEN = 'fixture-only-token'
  resetUsageState()

  const wireEvents = [
    {
      type: 'message_start',
      message: {
        id: 'wire-usage',
        type: 'message',
        role: 'assistant',
        model: 'test-model',
        content: [],
        stop_reason: null,
        stop_sequence: null,
        // Inflated partial usage (mirrors the proxy behaviour).
        usage: { input_tokens: 2_931_078, output_tokens: 0 },
      },
    },
    {
      type: 'content_block_start',
      index: 0,
      content_block: { type: 'thinking', thinking: '', signature: '' },
    },
    {
      type: 'content_block_delta',
      index: 0,
      delta: { type: 'thinking_delta', thinking: 'thinking' },
    },
    { type: 'content_block_stop', index: 0 },
    {
      type: 'content_block_start',
      index: 1,
      content_block: { type: 'text', text: '' },
    },
    {
      type: 'content_block_delta',
      index: 1,
      delta: { type: 'text_delta', text: 'answer' },
    },
    { type: 'content_block_stop', index: 1 },
    {
      type: 'message_delta',
      delta: { stop_reason: 'end_turn', stop_sequence: null },
      usage: {
        input_tokens: 558,
        cache_read_input_tokens: 642_432,
        output_tokens: 4430,
      },
    },
    { type: 'message_stop' },
  ]
  let position = 0
  const transport = async () =>
    new Response(
      new ReadableStream({
        pull(controller) {
          const event = wireEvents[position++]
          if (event) {
            controller.enqueue(
              new TextEncoder().encode(
                `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`,
              ),
            )
          } else {
            controller.close()
          }
        },
      }),
      {
        headers: {
          'content-type': 'text/event-stream',
          'request-id': 'fixture-request',
        },
      },
    )

  const emitted: AssistantMessage[] = []
  try {
    for await (const message of queryModelWithStreaming({
      messages: [],
      systemPrompt: asSystemPrompt([]),
      thinkingConfig: { type: 'disabled' } as any,
      tools: [],
      signal: new AbortController().signal,
      options: {
        model: 'test-model',
        isNonInteractiveSession: true,
        querySource: 'sdk',
        agents: [],
        hasAppendSystemPrompt: false,
        mcpTools: [],
        fetchOverride: transport as any,
      } as any,
    })) {
      if (message.type === 'assistant') emitted.push(message as AssistantMessage)
    }

    const blocks = emitted.filter(m => !m.isApiErrorMessage)
    expect(blocks.length).toBe(2)
    for (const m of blocks) {
      expect(m.message.stop_reason).toBe('end_turn')
      expect((m.message.usage as any).input_tokens).toBe(558)
      expect((m.message.usage as any).cache_read_input_tokens).toBe(642_432)
      expect((m.message.usage as any).output_tokens).toBe(4430)
    }
  } finally {
    if (previousMacro === undefined) delete (globalThis as any).MACRO
    else (globalThis as any).MACRO = previousMacro
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }
})
