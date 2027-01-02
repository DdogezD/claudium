import { describe, expect, test } from 'bun:test'
import type { UUID } from 'crypto'
import type {
  AttachmentMessage,
  CollapsedReadSearchGroup,
  RenderableMessage,
} from '../../types/message.js'
import { createAttachmentMessage } from '../../utils/attachments.js'
import { createAssistantMessage, createUserMessage } from '../../utils/messages.js'
import {
  type DiagnosticsGlyphContext,
  shouldShowDiagnosticsGlyph,
} from './diagnosticsGlyph.js'

const diagnostic = {
  message: 'Type mismatch',
  severity: 'Error' as const,
  range: { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } },
}

function diagnosticsMessage(fileCount = 1): AttachmentMessage {
  return createAttachmentMessage({
    type: 'diagnostics',
    files:
      fileCount === 0
        ? []
        : Array.from({ length: fileCount }, (_, i) => ({
            uri: `file:///tmp/f${i}.ts`,
            diagnostics: [diagnostic],
          })),
    isNew: true,
  })
}

function readToolUse(id = 'read-1') {
  return createAssistantMessage({
    content: [{ type: 'tool_use', id, name: 'Read', input: { file_path: '/tmp/a.ts' } }] as never,
  })
}

function readResult(id = 'read-1'): RenderableMessage {
  return createUserMessage({
    content: [{ type: 'tool_result', tool_use_id: id, content: 'x' }] as never,
    toolUseResult: { type: 'text' } as never,
  }) as unknown as RenderableMessage
}

function collapsedGroup(
  overrides: Partial<CollapsedReadSearchGroup> = {},
): CollapsedReadSearchGroup {
  const toolUse = readToolUse('read-1')
  return {
    type: 'collapsed_read_search',
    searchCount: 0,
    readCount: 1,
    listCount: 0,
    replCount: 0,
    memorySearchCount: 0,
    memoryReadCount: 0,
    memoryWriteCount: 0,
    readFilePaths: ['/tmp/a.ts'],
    searchArgs: [],
    latestDisplayHint: '/tmp/a.ts',
    messages: [toolUse],
    displayMessage: toolUse,
    uuid: 'collapsed-read-1' as UUID,
    timestamp: '',
    ...overrides,
  }
}

const baseCtx: DiagnosticsGlyphContext = {
  isVerbose: () => false,
  hasContentAfter: () => false,
  inProgressToolUseIDs: new Set(),
  isLoading: false,
  isTranscriptMode: false,
}

function thinkingMessage() {
  return createAssistantMessage({
    content: [{ type: 'thinking', thinking: 'working' }] as never,
  })
}

function glyphAfter(...preceding: RenderableMessage[]): boolean {
  const messages = [...preceding, diagnosticsMessage()]
  return shouldShowDiagnosticsGlyph(messages, messages.length - 1, baseCtx)
}

describe('shouldShowDiagnosticsGlyph', () => {
  test('draws by default when nothing precedes it', () => {
    expect(shouldShowDiagnosticsGlyph([diagnosticsMessage()], 0, baseCtx)).toBe(true)
  })

  test('draws under an assistant tool call and under plain text', () => {
    expect(glyphAfter(readToolUse())).toBe(true)
    expect(glyphAfter(createAssistantMessage({ content: 'Working on it' }))).toBe(true)
  })

  test('omits after tool output, attachments, and grouped tools', () => {
    expect(glyphAfter(readResult())).toBe(false)
    expect(
      glyphAfter(
        createAttachmentMessage({
          type: 'plan_file_reference',
          planFilePath: '/tmp/plan.md',
          planContent: '',
        }),
      ),
    ).toBe(false)
    expect(glyphAfter({ type: 'grouped_tool_use' } as RenderableMessage)).toBe(false)
  })

  test('omits on successive diagnostics notices so a run shares one glyph', () => {
    const messages = [diagnosticsMessage(), diagnosticsMessage()]
    expect(shouldShowDiagnosticsGlyph(messages, 1, baseCtx)).toBe(false)
  })

  test('ignores empty diagnostics notices that render nothing', () => {
    const messages = [readResult(), diagnosticsMessage(0), diagnosticsMessage()]
    expect(shouldShowDiagnosticsGlyph(messages, 2, baseCtx)).toBe(false)
    const onlyEmpty = [diagnosticsMessage(0), diagnosticsMessage()]
    expect(shouldShowDiagnosticsGlyph(onlyEmpty, 1, baseCtx)).toBe(true)
  })

  test('ignores hidden thinking blocks when finding the previous visible row', () => {
    const hidden = thinkingMessage()
    // Visible stack: active group hint row above, then the notice.
    const activeCtx: DiagnosticsGlyphContext = {
      ...baseCtx,
      inProgressToolUseIDs: new Set(['read-1']),
    }
    expect(
      shouldShowDiagnosticsGlyph(
        [collapsedGroup(), hidden, diagnosticsMessage()],
        2,
        activeCtx,
      ),
    ).toBe(false)
    // Two notices separated only by a hidden thinking block still share one glyph.
    expect(
      shouldShowDiagnosticsGlyph(
        [diagnosticsMessage(), hidden, diagnosticsMessage()],
        2,
        baseCtx,
      ),
    ).toBe(false)
    // A header-only group still hands the glyph through the hidden row.
    expect(
      shouldShowDiagnosticsGlyph(
        [collapsedGroup(), hidden, diagnosticsMessage()],
        2,
        baseCtx,
      ),
    ).toBe(true)
  })

  test('skips server_tool_use and microcompact boundary rows that render nothing', () => {
    const serverToolUse = createAssistantMessage({
      content: [
        {
          type: 'server_tool_use',
          id: 'srv-1',
          name: 'web_search',
          input: {},
        },
      ] as never,
    })
    expect(
      shouldShowDiagnosticsGlyph(
        [diagnosticsMessage(), serverToolUse, diagnosticsMessage()],
        2,
        baseCtx,
      ),
    ).toBe(false)
    const microcompact = {
      type: 'system',
      subtype: 'microcompact_boundary',
    } as RenderableMessage
    expect(
      shouldShowDiagnosticsGlyph(
        [diagnosticsMessage(), microcompact, diagnosticsMessage()],
        2,
        baseCtx,
      ),
    ).toBe(false)
  })

  test('draws under an idle collapsed read group (header only)', () => {
    expect(glyphAfter(collapsedGroup())).toBe(true)
  })

  test('omits after an active collapsed group with a hint row', () => {
    const ctx: DiagnosticsGlyphContext = {
      ...baseCtx,
      inProgressToolUseIDs: new Set(['read-1']),
    }
    const messages = [collapsedGroup(), diagnosticsMessage()]
    expect(shouldShowDiagnosticsGlyph(messages, 1, ctx)).toBe(false)
    const loadingCtx: DiagnosticsGlyphContext = { ...baseCtx, isLoading: true }
    expect(shouldShowDiagnosticsGlyph(messages, 1, loadingCtx)).toBe(false)
  })

  test('draws after an active collapsed group without any hint', () => {
    const ctx: DiagnosticsGlyphContext = {
      ...baseCtx,
      inProgressToolUseIDs: new Set(['read-1']),
    }
    const group = collapsedGroup({
      latestDisplayHint: undefined,
      readFilePaths: [],
      searchArgs: [],
    })
    const messages = [group, diagnosticsMessage()]
    expect(shouldShowDiagnosticsGlyph(messages, 1, ctx)).toBe(true)
  })

  test('omits after a collapsed group with hook timing or verbose output', () => {
    expect(glyphAfter(collapsedGroup({ hookTotalMs: 42, hookCount: 1 }))).toBe(false)
    const verboseCtx: DiagnosticsGlyphContext = {
      ...baseCtx,
      isVerbose: () => true,
    }
    const messages = [collapsedGroup(), diagnosticsMessage()]
    expect(shouldShowDiagnosticsGlyph(messages, 1, verboseCtx)).toBe(false)
  })

  test('checks whether another group is actually active before its hint counts', () => {
    const ctx: DiagnosticsGlyphContext = {
      ...baseCtx,
      isLoading: true,
      hasContentAfter: () => true,
    }
    const messages = [collapsedGroup(), diagnosticsMessage()]
    expect(shouldShowDiagnosticsGlyph(messages, 1, ctx)).toBe(true)
  })
})
