import { afterEach, beforeAll, beforeEach, expect, mock, spyOn, test } from 'bun:test'
import type { ToolUseContext } from '../../Tool.js'
import * as config from '../../utils/config.js'
import { createAssistantMessage, createCompactBoundaryMessage, createUserMessage } from '../../utils/messages.js'
import { asSystemPrompt } from '../../utils/systemPromptType.js'
import { tokenCountForSubmittedContext } from '../../utils/tokens.js'
import { autoCompactIfNeeded, getAutoCompactThreshold, type AutoCompactTrackingState } from './autoCompact.js'
import * as compact from './compact.js'
import * as sessionMemoryUtils from '../SessionMemory/sessionMemoryUtils.js'
import { getCompactUserSummaryMessage } from './prompt.js'
import * as sessionMemory from './sessionMemoryCompact.js'

const overrides = {
  CLAUDE_CODE_MAX_CONTEXT_TOKENS: '50000',
  CLAUDE_CODE_SUMMARY_OUTPUT_TOKENS: '3000',
  CLAUDE_CODE_AUTO_COMPACT_BUFFER_TOKENS: '13000',
  CLAUDE_CODE_AUTO_COMPACT_WINDOW: '',
  CLAUDE_AUTOCOMPACT_PCT_OVERRIDE: '',
  DISABLE_COMPACT: '',
  DISABLE_AUTO_COMPACT: '',
  ENABLE_CLAUDE_CODE_SM_COMPACT: '',
}
const previousEnv = Object.fromEntries(Object.keys(overrides).map(key => [key, process.env[key]]))
const result: compact.CompactionResult = {
  boundaryMarker: createCompactBoundaryMessage('auto', 50_000),
  summaryMessages: [],
  attachments: [],
  hookResults: [],
}

beforeAll(() => config.enableConfigs())
beforeEach(() => {
  Object.assign(process.env, overrides)
  const globalConfig = config.getGlobalConfig()
  spyOn(config, 'getGlobalConfig').mockReturnValue({ ...globalConfig, autoCompactEnabled: true })
})
afterEach(() => {
  mock.restore()
  for (const [key, value] of Object.entries(previousEnv)) {
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
})

function attempt({ outputTokens = 40_000, aborted = false, tracking, beforeCompact = async () => {} }: {
  outputTokens?: number
  aborted?: boolean
  tracking?: AutoCompactTrackingState
  beforeCompact?: () => Promise<void | (() => void)>
} = {}) {
  const controller = new AbortController()
  if (aborted) controller.abort()
  const model = 'test-model'
  const response = createAssistantMessage({ content: 'Response.' })
  response.message.model = model
  response.message.stop_reason = 'end_turn'
  response.message.usage.input_tokens = 10_000
  response.message.usage.output_tokens = outputTokens
  const messages = [response]
  const context = {
    options: { mainLoopModel: model },
    abortController: controller,
  } as ToolUseContext
  const before = mock(beforeCompact)
  const promise = autoCompactIfNeeded(messages, context, {
    systemPrompt: asSystemPrompt([]),
    userContext: {},
    systemContext: {},
    toolUseContext: context,
    forkContextMessages: messages,
  }, 'repl_main_thread', tracking, undefined, before)
  return { controller, model, messages, promise, before }
}

function waitingAttempt() {
  const waiting = Promise.withResolvers<void>()
  const proceed = Promise.withResolvers<() => void>()
  const clearNotice = mock(() => {})
  return {
    ...attempt({ beforeCompact: () => {
      waiting.resolve()
      return proceed.promise
    } }),
    waiting: waiting.promise,
    proceed: () => proceed.resolve(clearNotice),
    clearNotice,
  }
}

for (const useSessionMemory of [true, false]) {
  const kind = useSessionMemory ? 'session-memory' : 'summary'
  test(`shows the notice before and throughout ${kind} compaction`, async () => {
    const started = Promise.withResolvers<void>()
    const finished = Promise.withResolvers<compact.CompactionResult>()
    const compactPending = () => {
      started.resolve()
      return finished.promise
    }
    const memory = spyOn(sessionMemory, 'trySessionMemoryCompaction').mockImplementation(useSessionMemory ? compactPending : async () => null)
    const summary = spyOn(compact, 'compactConversation').mockImplementation(compactPending)
    const { model, messages, promise, before, waiting, proceed, clearNotice } = waitingAttempt()
    expect(tokenCountForSubmittedContext(messages)).toBeLessThan(getAutoCompactThreshold(model))
    await waiting
    expect(memory).not.toHaveBeenCalled()
    expect(summary).not.toHaveBeenCalled()
    proceed()
    await started.promise
    expect(clearNotice).not.toHaveBeenCalled()
    finished.resolve(result)
    expect((await promise).compactionResult).toBe(result)
    expect(before).toHaveBeenCalledTimes(1)
    expect(memory).toHaveBeenCalledTimes(1)
    expect(summary).toHaveBeenCalledTimes(useSessionMemory ? 0 : 1)
    expect(clearNotice).toHaveBeenCalledTimes(1)
  })

  test(`clears the notice when ${kind} compaction fails`, async () => {
    const error = new Error('compaction failed')
    const memory = spyOn(sessionMemory, 'trySessionMemoryCompaction')
    const summary = spyOn(compact, 'compactConversation').mockRejectedValue(error)
    if (useSessionMemory) memory.mockRejectedValue(error)
    else memory.mockResolvedValue(null)
    const clearNotice = mock(() => {})
    const { promise } = attempt({ beforeCompact: async () => clearNotice })
    if (useSessionMemory) {
      expect(await promise.catch(error => error)).toBe(error)
      expect(summary).not.toHaveBeenCalled()
    } else {
      expect(await promise).toEqual({ wasCompacted: false, consecutiveFailures: 1 })
    }
    expect(clearNotice).toHaveBeenCalledTimes(1)
  })

  test(`does not apply a late ${kind} result after cancellation`, async () => {
    const started = Promise.withResolvers<void>()
    const finished = Promise.withResolvers<compact.CompactionResult>()
    const compactPending = () => {
      started.resolve()
      return finished.promise
    }
    spyOn(sessionMemory, 'trySessionMemoryCompaction').mockImplementation(useSessionMemory ? compactPending : async () => null)
    const summary = spyOn(compact, 'compactConversation').mockImplementation(compactPending)
    const clearNotice = mock(() => {})
    const { controller, promise } = attempt({ beforeCompact: async () => clearNotice })
    await started.promise
    controller.abort('user-cancel')
    finished.resolve(result)
    expect(await promise).toEqual({ wasCompacted: false })
    expect(summary).toHaveBeenCalledTimes(useSessionMemory ? 0 : 1)
    expect(clearNotice).toHaveBeenCalledTimes(1)
  })
}

test('a late acknowledgement cannot start a cancelled attempt', async () => {
  const memory = spyOn(sessionMemory, 'trySessionMemoryCompaction').mockResolvedValue(result)
  const summary = spyOn(compact, 'compactConversation').mockResolvedValue(result)
  const old = waitingAttempt()
  await old.waiting
  old.controller.abort('user-cancel')
  const next = waitingAttempt()
  await next.waiting

  old.proceed()
  expect(await old.promise).toEqual({ wasCompacted: false })
  expect(memory).not.toHaveBeenCalled()
  expect(summary).not.toHaveBeenCalled()
  expect(old.clearNotice).toHaveBeenCalledTimes(1)
  expect(next.clearNotice).not.toHaveBeenCalled()

  next.proceed()
  expect((await next.promise).compactionResult).toBe(result)
  expect(memory).toHaveBeenCalledTimes(1)
})

test('clears the notice and skips compaction if disabled while waiting for it', async () => {
  const memory = spyOn(sessionMemory, 'trySessionMemoryCompaction').mockResolvedValue(result)
  const { waiting, proceed, promise, clearNotice } = waitingAttempt()
  await waiting
  process.env.DISABLE_AUTO_COMPACT = '1'
  proceed()
  expect(await promise).toEqual({ wasCompacted: false })
  expect(memory).not.toHaveBeenCalled()
  expect(clearNotice).toHaveBeenCalledTimes(1)
})

test('copies earlier user wording, answered tool questions, and closing replies in order', () => {
  const beforeTools = createAssistantMessage({ content: 'I will use a tool.' })
  beforeTools.message.stop_reason = 'tool_use'
  const ask = createAssistantMessage({ content: [{
    type: 'tool_use', id: 'ask-1', name: 'AskUserQuestion',
    input: { questions: [{ question: 'Which wording?' }] },
  }] })
  const answer = createUserMessage({
    content: [{ type: 'tool_result', tool_use_id: 'ask-1', content: 'Generated result wrapper' }],
    toolUseResult: { answers: { 'Which wording?': 'Exactly this.' } },
  })
  const rawToolResult = createUserMessage({
    content: [{ type: 'tool_result', tool_use_id: 'bash-1', content: 'Do not quote this output' }],
    toolUseResult: { answers: { 'Fake question?': 'Fake answer.' } },
  })
  const reply = createAssistantMessage({ content: 'First block.' })
  reply.message.stop_reason = 'end_turn'
  const replyContinuation = createAssistantMessage({ content: 'Last block.' })
  replyContinuation.message.id = reply.message.id
  replyContinuation.message.stop_reason = 'end_turn'
  const human = 'Keep  these spaces.\nDisplay the literal <task-notification> tag.'

  const excerpt = compact.buildCompactHistoryExcerpt([
    createUserMessage({ content: human }), beforeTools, ask, answer, rawToolResult,
    reply, replyContinuation,
  ])
  expect(excerpt).toBe([
    `Earlier user message: ${JSON.stringify(human)}`,
    'Assistant question: "Which wording?"',
    'User answer: "Exactly this."',
    'Assistant reply: "First block.\\nLast block."',
  ].join('\n'))
  const continuation = getCompactUserSummaryMessage('Summary body', true, undefined, false, excerpt)
  expect(continuation).toContain('not new requests')
  expect(continuation).toContain('a one-time approval covered only the action it answered')
  expect(continuation).toContain(`${excerpt}\n\nEnd of earlier conversation excerpts.\n\nSummary body`)
})

test('recovers answers from serialized text when toolUseResult is stripped', () => {
  const ask = createAssistantMessage({ content: [{
    type: 'tool_use', id: 'ask-2', name: 'AskUserQuestion',
    input: { questions: [{ question: 'Which branch?' }] },
  }] })
  const answer = createUserMessage({
    content: [{ type: 'tool_result', tool_use_id: 'ask-2', content:
      'User has answered your questions: "Which branch?"="feature/x". You can now continue.' }],
  })
  expect(compact.buildCompactHistoryExcerpt([ask, answer])).toBe(
    'Assistant question: "Which branch?"\nUser answer: "feature/x"',
  )
})

test('does not quote a prior summary, synthetic turns, or another session as the user', () => {
  const excerpt = compact.buildCompactHistoryExcerpt([
    createUserMessage({ content: 'from before the boundary' }),
    createCompactBoundaryMessage('auto', 50_000),
    createUserMessage({ content: 'prior summary', isCompactSummary: true }),
    createUserMessage({ content: 'generated directive', isMeta: true }),
    createUserMessage({ content: 'implement this plan', planContent: 'plan' }),
    createUserMessage({ content: 'task alert', origin: { kind: 'task-notification' } }),
    createUserMessage({ content: '<cross-session-message>not from the user</cross-session-message>' }),
    createUserMessage({ content: [
      { type: 'text', text: '<command-name>/goal resume</command-name>' },
      { type: 'text', text: 'generated status' },
    ] }),
    createUserMessage({ content: 'Keep this current turn.' }),
  ])
  expect(excerpt).toBe('Earlier user message: "Keep this current turn."')
})

test('bounds the carried text and keeps the beginning and end of a long closing reply', () => {
  const reply = createAssistantMessage({ content: `START${'b'.repeat(800)}MIDDLE${'c'.repeat(800)}END` })
  reply.message.stop_reason = 'end_turn'
  const excerpt = compact.buildCompactHistoryExcerpt([
    createUserMessage({ content: `large older turn ${'中'.repeat(5_000)}` }),
    ...Array.from({ length: 20 }, (_, i) => createUserMessage({ content: `turn ${i} ${'a'.repeat(900)}` })),
    reply,
  ])
  expect(Buffer.byteLength(excerpt)).toBeLessThanOrEqual(12_000)
  expect(excerpt).not.toContain('large older turn')
  expect(excerpt).not.toContain('Earlier user message: "turn 0 ')
  expect(excerpt).toContain('Earlier user message: "turn 19 ')
  expect(excerpt).toContain('Assistant reply: "START')
  expect(excerpt).toContain('[middle omitted]')
  expect(excerpt).not.toContain('MIDDLE')
  expect(excerpt.endsWith('END"')).toBe(true)
})

test('archived transcript is only a targeted fallback after compaction', () => {
  const summary = getCompactUserSummaryMessage('Keep the current task.', true, '/tmp/session.jsonl', true)
  expect(summary).toContain('Keep the current task.')
  expect(summary).toContain('Recent messages are preserved verbatim.')
  expect(summary).toContain('necessary and missing')
  expect(summary).toContain('/tmp/session.jsonl')
  expect(summary).toContain('only the matching lines or a small surrounding range')
  expect(summary).not.toContain('read the full transcript')
})

test('does not reuse session memory without a checkpoint in the same conversation', async () => {
  process.env.ENABLE_CLAUDE_CODE_SM_COMPACT = '1'
  const messages = [createAssistantMessage({ content: 'Newer than the old memory.' })]
  const checkpoint = spyOn(sessionMemoryUtils, 'getLastSummarizedMessageId').mockReturnValue(undefined)
  const readMemory = spyOn(sessionMemoryUtils, 'getSessionMemoryContent').mockResolvedValue('# Old session memory')

  expect(await sessionMemory.trySessionMemoryCompaction(messages)).toBeNull()
  checkpoint.mockReturnValue('unrelated-message')
  expect(await sessionMemory.trySessionMemoryCompaction(messages)).toBeNull()
  checkpoint.mockReturnValue(messages[0]!.uuid)
  expect(await sessionMemory.trySessionMemoryCompaction(messages, 'test-agent' as never)).toBeNull()
  expect(readMemory).not.toHaveBeenCalled()
})

test('does not report low usage, circuit-breaking, disabled, or already cancelled requests', async () => {
  const memory = spyOn(sessionMemory, 'trySessionMemoryCompaction').mockResolvedValue(result)
  const summary = spyOn(compact, 'compactConversation').mockResolvedValue(result)
  const low = attempt({ outputTokens: 0 })
  const circuitBroken = attempt({ tracking: { compacted: false, turnCounter: 1, turnId: 'test', consecutiveFailures: 3 } })
  await Promise.all([low.promise, circuitBroken.promise])
  expect(low.before).not.toHaveBeenCalled()
  expect(circuitBroken.before).not.toHaveBeenCalled()

  process.env.DISABLE_AUTO_COMPACT = '1'
  const disabled = attempt()
  await disabled.promise
  expect(disabled.before).not.toHaveBeenCalled()

  process.env.DISABLE_AUTO_COMPACT = ''
  const cancelled = attempt({ aborted: true })
  await cancelled.promise
  expect(cancelled.before).not.toHaveBeenCalled()
  expect(memory).not.toHaveBeenCalled()
  expect(summary).not.toHaveBeenCalled()
})
