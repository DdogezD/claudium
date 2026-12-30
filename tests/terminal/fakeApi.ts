// Fake Anthropic-compatible API used by the terminal E2E suite. It serves
// /v1/messages as plain JSON (startup API-key probe, /model validation) and
// as an Anthropic-style SSE stream (conversation turns), records every
// request for assertions, and can hold a request open so tests can cancel it.

export const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms))

export interface FakeApiRequest {
  path: string
  method: string
  headers: Record<string, string>
  body: any
}

function contentBlocks(lastMessage: any): any[] {
  const content = lastMessage?.content
  if (Array.isArray(content)) return content
  if (typeof content === 'string') return [{ type: 'text', text: content }]
  return []
}

// The request's last user message also carries system reminders and possibly
// an interrupted-turn marker; keep only the visible user prompt text.
function userTextFrom(blocks: any[]): string {
  return blocks
    .filter(block => block?.type === 'text' && typeof block.text === 'string')
    .map(block => String(block.text).trim())
    .filter(
      text =>
        text.length > 0 &&
        !text.startsWith('<') &&
        !text.includes('[Request interrupted by user]'),
    )
    .join(' ')
    .replace(/\[Request interrupted by user\]/g, '')
    .trim()
}

function sseEvent(event: any): string {
  return `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`
}

export class FakeApiServer {
  readonly requests: FakeApiRequest[] = []
  readonly abortCounts = { value: 0 }
  private readonly server: any
  private counter = 0

  constructor() {
    this.server = Bun.serve({
      hostname: '127.0.0.1',
      port: 0,
      fetch: (request: Request) => this.handle(request),
    })
  }

  get port(): number {
    return this.server.port
  }

  get url(): string {
    return `http://127.0.0.1:${this.server.port}`
  }

  get streamingRequests(): FakeApiRequest[] {
    return this.requests.filter(request => request.body?.stream === true)
  }

  stop(): void {
    try {
      this.server.stop(true)
    } catch {}
  }

  private async handle(request: Request): Promise<Response> {
    const url = new URL(request.url)
    let body: any = {}
    try {
      body = await request.json()
    } catch {}
    const headers: Record<string, string> = {}
    request.headers.forEach((value, key) => {
      headers[key.toLowerCase()] = value
    })
    this.requests.push({ path: url.pathname, method: request.method, headers, body })
    if (!url.pathname.endsWith('/messages')) {
      return new Response('not found', { status: 404 })
    }

    const model = typeof body.model === 'string' ? body.model : 'fixture-model'
    const id = `msg_fixture_${++this.counter}`

    if (model === 'bad-model') {
      return Response.json(
        {
          type: 'error',
          error: { type: 'not_found_error', message: 'model: bad-model' },
        },
        { status: 404 },
      )
    }

    if (model === 'slow-model') {
      let aborted = false
      const onAbort = () => {
        aborted = true
      }
      request.signal.addEventListener('abort', onAbort)
      try {
        for (let i = 0; i < 100 && !aborted && !request.signal.aborted; i++) {
          await sleep(100)
        }
      } finally {
        request.signal.removeEventListener('abort', onAbort)
      }
      if (aborted || request.signal.aborted) {
        this.abortCounts.value++
        return new Response('aborted', { status: 499 })
      }
    }

    if (!body.stream) {
      return Response.json({
        id,
        type: 'message',
        role: 'assistant',
        model,
        content: [{ type: 'text', text: 'ok' }],
        stop_reason: 'end_turn',
        stop_sequence: null,
        usage: { input_tokens: 1, output_tokens: 1 },
      })
    }

    const last = Array.isArray(body.messages) ? body.messages.at(-1) : undefined
    const blocks = contentBlocks(last)
    const userText = userTextFrom(blocks)
    const hasImage = blocks.some(block => block?.type === 'image')
    const slow = userText.includes('SLOW_STREAM')
    // STREAM:<count>:<intervalMs>[:<chunkChars>] — emit many small text_delta
    // events at a fixed cadence for frame-rate/memory perf tests.
    const streamMatch = /\bSTREAM:(\d+):(\d+)(?::(\d+))?/.exec(userText)
    const streamCount = streamMatch ? Number(streamMatch[1]) : 0
    const streamIntervalMs = streamMatch ? Number(streamMatch[2]) : 0
    const streamChunkChars = streamMatch?.[3] ? Number(streamMatch[3]) : 24
    const isCompaction = userText.startsWith('CRITICAL: Respond with TEXT ONLY.') &&
      userText.includes('Your task is to create a detailed summary of the conversation so far')
    const replyText = isCompaction
      ? '<summary>Fixture compact summary.</summary>'
      : hasImage
        ? userText
          ? `Got image and text: ${userText}`
          : 'Got the image.'
        : userText
          ? `Reply: ${userText}`
          : 'Reply from fixture.'

    const head = [
      {
        type: 'message_start',
        message: {
          id,
          type: 'message',
          role: 'assistant',
          model,
          content: [],
          stop_reason: null,
          stop_sequence: null,
          usage: { input_tokens: 10, output_tokens: 0 },
        },
      },
      { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
    ]
    const tail = [
      { type: 'content_block_stop', index: 0 },
      {
        type: 'message_delta',
        delta: { stop_reason: 'end_turn', stop_sequence: null },
        usage: { output_tokens: 5 },
      },
      { type: 'message_stop' },
    ]
    const encoder = new TextEncoder()
    let countedAbort = false
    const markAbort = () => {
      if (!countedAbort) {
        countedAbort = true
        this.abortCounts.value++
      }
    }
    const stream = new ReadableStream<Uint8Array>({
      start: async controller => {
        try {
          controller.enqueue(encoder.encode(head.map(sseEvent).join('')))
          if (slow) {
            controller.enqueue(
              encoder.encode(
                sseEvent({
                  type: 'content_block_delta',
                  index: 0,
                  delta: { type: 'text_delta', text: 'Partial reply...' },
                }),
              ),
            )
            const onAbort = () => markAbort()
            request.signal.addEventListener('abort', onAbort)
            if (request.signal.aborted) markAbort()
            try {
              for (let i = 0; i < 120 && !countedAbort && !request.signal.aborted; i++) {
                await sleep(100)
              }
            } finally {
              request.signal.removeEventListener('abort', onAbort)
            }
            if (countedAbort || request.signal.aborted) {
              markAbort()
              try {
                controller.close()
              } catch {}
              return
            }
          }
          if (streamCount > 0) {
            const onAbort = () => markAbort()
            request.signal.addEventListener('abort', onAbort)
            if (request.signal.aborted) markAbort()
            try {
              const chunkChars = Math.max(4, Math.floor(streamChunkChars) || 24)
              for (let i = 0; i < streamCount && !countedAbort && !request.signal.aborted; i++) {
                const body = `line ${i} ${'x'.repeat(chunkChars)}`
                controller.enqueue(
                  encoder.encode(
                    sseEvent({
                      type: 'content_block_delta',
                      index: 0,
                      delta: { type: 'text_delta', text: `${body}\n` },
                    }),
                  ),
                )
                if (streamIntervalMs > 0) await sleep(streamIntervalMs)
              }
            } finally {
              request.signal.removeEventListener('abort', onAbort)
            }
            if (countedAbort || request.signal.aborted) {
              markAbort()
              try {
                controller.close()
              } catch {}
              return
            }
          } else {
            const delta = sseEvent({
              type: 'content_block_delta',
              index: 0,
              delta: { type: 'text_delta', text: replyText },
            })
            controller.enqueue(encoder.encode(delta))
          }
          controller.enqueue(encoder.encode(tail.map(sseEvent).join('')))
          controller.close()
        } catch {}
      },
      cancel: () => {
        if (slow) markAbort()
      },
    })
    return new Response(stream, {
      headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' },
    })
  }
}
