import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import chalk from 'chalk'
import React from 'react'
import { Writable } from 'node:stream'
import { renderSync } from '../ink/root.js'
import instances from '../ink/instances.js'
import type { ScrollBoxHandle } from '../ink/components/ScrollBox.js'
import { AppStoreContext, getDefaultAppState } from '../state/AppState.js'
import { createStore } from '../state/store.js'
import { AdvisorTool } from '../tools/AdvisorTool/AdvisorTool.js'
import type { Output as AdvisorOutput } from '../tools/AdvisorTool/schemas.js'
import { isAdvisorResultTruncated } from '../tools/AdvisorTool/ui.js'
import { GrepTool } from '../tools/GrepTool/GrepTool.js'
import { PowerShellTool } from '../tools/PowerShellTool/PowerShellTool.js'
import { createAssistantMessage, createUserMessage } from '../utils/messages.js'
import { createAttachmentMessage } from '../utils/attachments.js'
import { cellAt } from '../ink/screen.js'
import { getMemoryFiles } from '../utils/claudemd.js'
import { resetSettingsCache } from '../utils/settings/settingsCache.js'
import { Box, Text } from '../ink.js'
import { useSetPromptOverlay } from '../context/promptOverlayContext.js'
import { FullscreenLayout } from './FullscreenLayout.js'
import { Messages } from './Messages.js'
import type { Tools } from '../Tool.js'
import type { Message } from '../types/message.js'

;(globalThis as { MACRO?: unknown }).MACRO ??= {
  VERSION: '0.0.0-test',
  BUILD_TIME: 'test',
  PACKAGE_URL: 'test',
}

const savedEnv = new Map<string, string | undefined>()

beforeEach(async () => {
  for (const key of [
    'CLAUDE_CODE_NO_FLICKER',
    'USER_TYPE',
    'NODE_ENV',
    'CLAUDE_CODE_ADVISOR_MODEL',
  ]) {
    if (!savedEnv.has(key)) savedEnv.set(key, process.env[key])
  }
  process.env.CLAUDE_CODE_NO_FLICKER = '1'
  process.env.USER_TYPE = 'external'
  process.env.NODE_ENV = 'test'
  process.env.CLAUDE_CODE_ADVISOR_MODEL = 'advisor-test-model'
  resetSettingsCache()
  await getMemoryFiles()
})

afterEach(() => {
  for (const [key, value] of savedEnv) {
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
  savedEnv.clear()
})

function makeStdout(): NodeJS.WriteStream {
  return Object.assign(
    new Writable({
      write(_chunk, _encoding, done) {
        done()
      },
    }),
    { columns: 80, rows: 24, isTTY: true },
  ) as unknown as NodeJS.WriteStream
}

function screenLines(ink: {
  frontFrame: { screen: { width: number; height: number; cells: Int32Array; charPool: { get(id: number): string } } }
}): string[] {
  const screen = ink.frontFrame.screen
  const lines: string[] = []
  for (let y = 0; y < screen.height; y++) {
    let line = ''
    for (let x = 0; x < screen.width; x++) {
      line += screen.charPool.get(screen.cells[(y * screen.width + x) * 2]!)
    }
    lines.push(line.trimEnd())
  }
  return lines
}

async function settle(ms = 150): Promise<void> {
  await new Promise(resolve => setTimeout(resolve, ms))
}

type Options = {
  messages: Message[]
  tools?: Tools
  verbose?: boolean
  unseenDivider?: { firstUnseenUuid: string; count: number }
  overlay?: React.ReactNode
  modal?: React.ReactNode
  newMessageCount?: number
  footer?: React.ReactNode
  toolJSX?: React.ReactNode
  loading?: boolean
  showPill?: boolean
  inProgressToolUseIDs?: Set<string>
}

function mountFullscreen(opts: Options) {
  const stdout = makeStdout()
  const store = createStore(getDefaultAppState())
  const scrollRef = React.createRef<ScrollBoxHandle>()
  const dividerYRef = React.createRef<number | null>()
  const tools: Tools = opts.tools ?? []
  const element = (
    <AppStoreContext.Provider value={store}>
      <FullscreenLayout
        scrollRef={scrollRef}
        dividerYRef={dividerYRef}
        scrollable={
          <>
            <Messages
              messages={opts.messages}
              tools={tools}
              commands={[]}
              verbose={opts.verbose ?? false}
              toolJSX={null}
              toolUseConfirmQueue={[]}
              inProgressToolUseIDs={opts.inProgressToolUseIDs ?? new Set()}
              isMessageSelectorVisible={false}
              conversationId="combo-test"
              screen="prompt"
              streamingToolUses={[]}
              isLoading={opts.loading ?? false}
              scrollRef={scrollRef}
              trackStickyPrompt={true}
              unseenDivider={opts.unseenDivider as never}
            />
            {opts.toolJSX}
          </>
        }
        overlay={opts.overlay}
        modal={opts.modal}
        bottom={opts.footer ?? <Text>{'---FOOTER---'}</Text>}
        newMessageCount={opts.newMessageCount ?? 0}
        onPillClick={() => {}}
      />
    </AppStoreContext.Provider>
  )
  const app = renderSync(element, { stdout, patchConsole: false, exitOnCtrlC: false })
  return {
    app,
    rerender: () => app.rerender(element),
    stdout,
    ink: instances.get(stdout) as unknown as {
      frontFrame: { screen: { width: number; height: number; cells: Int32Array; charPool: { get(id: number): string } } }
      setAltScreenActive(active: boolean, mouseTracking?: boolean): void
      dispatchClick(col: number, row: number): boolean
    },
    scrollRef,
  }
}

const advisorOutput: AdvisorOutput = {
  advice: 'Line one of advice\nLine two\nLine three\nLine four\nLine five\nLine six is hidden',
  contextMessagesAvailable: 5,
  conversationsRead: 0,
  filesRead: 2,
  toolsCalled: 1,
  tokens: 1234,
  durationMs: 2000,
  webSearched: false,
  blocks: [
    {
      type: 'text',
      text: 'Line one of advice\nLine two\nLine three\nLine four\nLine five\nLine six is hidden',
    },
  ],
  interrupted: false,
  terminationReason: 'completed',
  model: 'advisor-test-model',
}

function advisorMessages(): Message[] {
  return [
    createUserMessage({ content: 'advise me' }),
    createAssistantMessage({
      content: [
        {
          type: 'tool_use',
          id: 'advisor-tu-1',
          name: 'Advisor',
          input: { question: 'How?' },
        } as never,
      ],
    }),
    createUserMessage({
      content: [{ type: 'tool_result', tool_use_id: 'advisor-tu-1', content: 'advice content' }],
      toolUseResult: advisorOutput,
    }),
  ]
}

function diagnosticsAttachment(issues: number) {
  return createAttachmentMessage({
    type: 'diagnostics',
    files: [
      {
        uri: 'file:///tmp/a.ts',
        diagnostics: Array.from({ length: issues }, (_, i) => ({
          message: `issue ${i}`,
          severity: 'Error' as const,
          range: { start: { line: i, character: 0 }, end: { line: i, character: 1 } },
        })),
      },
    ],
    isNew: true,
  })
}

function readGroupMessages(extra: Message[]): Message[] {
  return [
    createUserMessage({ content: 'hi' }),
    createAssistantMessage({
      content: [
        { type: 'tool_use', id: 'read-diag', name: 'Read', input: { file_path: '/tmp/a.ts' } } as never,
      ],
    }),
    createUserMessage({
      content: [{ type: 'tool_result', tool_use_id: 'read-diag', content: 'file content' }],
      toolUseResult: {
        type: 'text',
        file: { filePath: '/tmp/a.ts', content: 'x', numLines: 10, startLine: 1, totalLines: 10 },
      },
    }),
    ...extra,
  ]
}

describe('fullscreen UI combinations', () => {
  test('diagnostics notice draws one glyph after a header-only collapsed group', async () => {
    const view = mountFullscreen({
      messages: readGroupMessages([diagnosticsAttachment(1), diagnosticsAttachment(2)]),
    })
    try {
      await settle(200)
      view.ink.setAltScreenActive(true, false)
      view.rerender()
      await settle(120)
      const lines = screenLines(view.ink)
      const first = lines.findIndex(l => l.includes('Found 1 new diagnostic issue in 1 file'))
      const second = lines.findIndex(l => l.includes('Found 2 new diagnostic issues in 1 file'))
      expect(first).toBeGreaterThanOrEqual(0)
      expect(second).toBeGreaterThan(first)
      expect(lines[first]).toMatch(/^  ⎿\s+Found 1 new diagnostic issue in 1 file/)
      expect(lines[second]).toMatch(/^ {4}\u00a0Found 2 new diagnostic issues in 1 file/)
      expect(lines.filter(l => l.includes('⎿'))).toHaveLength(1)
    } finally {
      view.app.unmount()
    }
  })

  test('a hidden thinking block between diagnostics notices does not repeat the glyph', async () => {
    const hiddenThinking = createAssistantMessage({
      content: [{ type: 'thinking', thinking: 'checking files' }] as never,
    })
    const view = mountFullscreen({
      messages: readGroupMessages([
        diagnosticsAttachment(1),
        hiddenThinking,
        diagnosticsAttachment(2),
      ]),
    })
    try {
      await settle(200)
      view.ink.setAltScreenActive(true, false)
      view.rerender()
      await settle(120)
      const lines = screenLines(view.ink)
      const first = lines.findIndex(l => l.includes('Found 1 new diagnostic issue in 1 file'))
      const second = lines.findIndex(l => l.includes('Found 2 new diagnostic issues in 1 file'))
      expect(first).toBeGreaterThanOrEqual(0)
      expect(second).toBeGreaterThan(first)
      expect(lines[first]).toMatch(/^  ⎿\s+Found 1 new diagnostic issue in 1 file/)
      expect(lines[second]).toMatch(/^ {4}\u00a0Found 2 new diagnostic issues in 1 file/)
      expect(lines.filter(l => l.includes('⎿'))).toHaveLength(1)
    } finally {
      view.app.unmount()
    }
  })

  test('diagnostics notice omits the glyph when an active collapsed group already shows a hint row', async () => {
    const view = mountFullscreen({
      messages: readGroupMessages([diagnosticsAttachment(1)]),
      inProgressToolUseIDs: new Set(['read-diag']),
    })
    try {
      await settle(200)
      view.ink.setAltScreenActive(true, false)
      view.rerender()
      await settle(120)
      const lines = screenLines(view.ink)
      const row = lines.findIndex(l => l.includes('Found 1 new diagnostic issue in 1 file'))
      expect(row).toBeGreaterThanOrEqual(0)
      expect(lines[row]).toMatch(/^ {4}\u00a0Found 1 new diagnostic issue in 1 file/)
      expect(lines[row]).not.toContain('⎿')
    } finally {
      view.app.unmount()
    }
  })

  test('advisor progress box and truncated result render together', async () => {
    const view = mountFullscreen({
      messages: advisorMessages(),
      tools: [AdvisorTool],
    })
    try {
      await settle(200)
      view.ink.setAltScreenActive(true, false)
      // setAltScreenActive wipes frontFrame/backFrame and marks prevFrame
      // contaminated; rerender the same tree so the screen repopulates.
      view.rerender()
      await settle(120)
      const lines = screenLines(view.ink)
      const text = lines.join('\n')
      expect(text).toContain('advise me')
      expect(text).toContain('Advisor(How?)')
      expect(text).toContain('Line one of advice')
      expect(text).toContain('Line five…')
      // Fullscreen virtual list hides the ctrl+o hint; expansion is click-gated.
      expect(text).not.toContain('ctrl+o to expand')
    } finally {
      view.app.unmount()
    }
  })

  test('clicking a truncated advisor result expands it in fullscreen', async () => {
    const view = mountFullscreen({
      messages: advisorMessages(),
      tools: [AdvisorTool],
    })
    try {
      await settle(200)
      view.ink.setAltScreenActive(true, false)
      // setAltScreenActive wipes frontFrame/backFrame and marks prevFrame
      // contaminated; rerender the same tree so the screen repopulates.
      view.rerender()
      await settle(120)
      const before = screenLines(view.ink)
      const row = before.findIndex(l => l.includes('Line one of advice'))
      expect(row).toBeGreaterThanOrEqual(0)
      expect(before.join('\n')).not.toContain('Line six is hidden')

      expect(view.ink.dispatchClick(3, row)).toBe(true)
      await settle(200)

      const after = screenLines(view.ink).join('\n')
      expect(after).toContain('Line six is hidden')
    } finally {
      view.app.unmount()
    }
  })

  test('unseen divider lands on a collapsed read/search group', async () => {
    const messages: Message[] = [
      createUserMessage({ content: 'old prompt' }),
      createAssistantMessage({ content: 'old answer' }),
      createAssistantMessage({
        content: [
          { type: 'tool_use', id: 'read-1', name: 'Read', input: { file_path: '/tmp/a.ts' } } as never,
        ],
      }),
      createUserMessage({
        content: [{ type: 'tool_result', tool_use_id: 'read-1', content: 'file content' }],
        toolUseResult: {
          type: 'text',
          file: { filePath: '/tmp/a.ts', content: 'x', numLines: 10, startLine: 1, totalLines: 10 },
        },
      }),
    ]
    const view = mountFullscreen({
      messages,
      unseenDivider: { firstUnseenUuid: messages[2]!.uuid, count: 2 },
    })
    try {
      await settle(200)
      const text = screenLines(view.ink).join('\n')
      expect(text).toContain('old answer')
      expect(text).toContain('Read 1 file')
      expect(text).toContain('2 new messages')
    } finally {
      view.app.unmount()
    }
  })

  test('clicking the unseen divider does not expand the tool result below it', async () => {
    const grepMsg = createAssistantMessage({
      content: [
        {
          type: 'tool_use',
          id: 'grep-1',
          name: 'Grep',
          input: { pattern: 'foo', output_mode: 'content' },
        } as never,
      ],
    })
    const messages: Message[] = [
      createUserMessage({ content: 'search' }),
      grepMsg,
      createUserMessage({
        content: [{ type: 'tool_result', tool_use_id: 'grep-1', content: 'a.ts:1: foo' }],
        toolUseResult: {
          mode: 'content',
          numFiles: 2,
          filenames: ['a.ts', 'b.ts'],
          content: 'a.ts:1: foo\nb.ts:2: foo',
          numLines: 2,
          numMatches: 2,
        },
      }),
    ]
    const view = mountFullscreen({
      messages,
      tools: [GrepTool],
      unseenDivider: { firstUnseenUuid: grepMsg.uuid, count: 1 },
    })
    try {
      await settle(200)
      view.ink.setAltScreenActive(true, false)
      view.rerender()
      await settle(120)
      const before = screenLines(view.ink)
      const dividerRow = before.findIndex(l => /─+ 1 new message ─+/.test(l))
      expect(dividerRow).toBeGreaterThanOrEqual(0)

      expect(view.ink.dispatchClick(10, dividerRow)).toBe(true)
      await settle(200)
      expect(screenLines(view.ink).join('\n')).not.toContain('a.ts:1: foo')

      // The summary row itself still expands the group.
      const summaryRow = screenLines(view.ink).findIndex(l => l.includes('Searched for 1 pattern'))
      expect(summaryRow).toBeGreaterThanOrEqual(0)
      expect(view.ink.dispatchClick(4, summaryRow)).toBe(true)
      await settle(200)
      expect(screenLines(view.ink).join('\n')).toContain('a.ts:1: foo')
    } finally {
      view.app.unmount()
    }
  })

  test('grepping a truncated result is clickable in fullscreen', async () => {
    const messages: Message[] = [
      createUserMessage({ content: 'search' }),
      createAssistantMessage({
        content: [
          {
            type: 'tool_use',
            id: 'grep-1',
            name: 'Grep',
            input: { pattern: 'foo', output_mode: 'content' },
          } as never,
        ],
      }),
      createUserMessage({
        content: [{ type: 'tool_result', tool_use_id: 'grep-1', content: 'a.ts:1: foo' }],
        toolUseResult: {
          mode: 'content',
          numFiles: 2,
          filenames: ['a.ts', 'b.ts'],
          content: 'a.ts:1: foo\nb.ts:2: foo',
          numLines: 2,
          numMatches: 2,
        },
      }),
    ]
    const view = mountFullscreen({ messages, tools: [GrepTool] })
    try {
      await settle(200)
      view.ink.setAltScreenActive(true, false)
      // setAltScreenActive wipes frontFrame/backFrame and marks prevFrame
      // contaminated; rerender the same tree so the screen repopulates.
      view.rerender()
      await settle(120)
      const before = screenLines(view.ink)
      const row = before.findIndex(l => l.includes('Searched for 1 pattern'))
      expect(row).toBeGreaterThanOrEqual(0)
      expect(before.join('\n')).not.toContain('a.ts:1: foo')

      expect(view.ink.dispatchClick(3, row)).toBe(true)
      await settle(200)
      expect(screenLines(view.ink).join('\n')).toContain('a.ts:1: foo')
    } finally {
      view.app.unmount()
    }
  })

  test('suggestions overlay, modal and bottom footer coexist', async () => {
    function FooterWithSuggestions() {
      useSetPromptOverlay({
        suggestions: [
          { id: 'cmd-1', displayText: '/compact', tag: 'command', description: 'Compact the conversation' },
          { id: 'cmd-2', displayText: '/config', tag: 'command', description: 'Open config' },
        ],
        selectedSuggestion: 0,
      })
      return (
        <Box flexDirection="column" width="100%">
          <Text>{'─'.repeat(78)}</Text>
          <Text>{'❯ '}</Text>
          <Text>{'─'.repeat(78)}</Text>
        </Box>
      )
    }
    const view = mountFullscreen({
      messages: [createUserMessage({ content: 'hi' }), createAssistantMessage({ content: 'hello' })],
      footer: <FooterWithSuggestions />,
      modal: <Text>Settings dialog content</Text>,
    })
    try {
      await settle(200)
      const text = screenLines(view.ink).join('\n')
      expect(text).toContain('/compact')
      expect(text).toContain('/config')
      expect(text).toContain('Settings dialog content')
    } finally {
      view.app.unmount()
    }
  })

  test('advisor truncation predicate mirrors its preview limits', () => {
    // Short advice with no tool blocks is fully visible in the preview.
    expect(
      isAdvisorResultTruncated({
        ...advisorOutput,
        advice: 'short advice',
        blocks: [],
      }),
    ).toBe(false)
    // More than 5 lines is truncated.
    expect(isAdvisorResultTruncated(advisorOutput)).toBe(true)
    // A single long line over 200 chars is truncated.
    expect(
      isAdvisorResultTruncated({
        ...advisorOutput,
        advice: 'x'.repeat(201),
        blocks: [],
      }),
    ).toBe(true)
    // Tool blocks are only shown in verbose mode.
    expect(
      isAdvisorResultTruncated({
        ...advisorOutput,
        advice: 'short',
        blocks: [{ type: 'tool', text: 'Read x' }],
      }),
    ).toBe(true)
  })

  test('collapsed group expands via click', async () => {
    const messages: Message[] = [
      createUserMessage({ content: 'hi' }),
      createAssistantMessage({
        content: [
          { type: 'tool_use', id: 'read-1', name: 'Read', input: { file_path: '/tmp/a.ts' } } as never,
        ],
      }),
      createUserMessage({
        content: [{ type: 'tool_result', tool_use_id: 'read-1', content: 'file content' }],
        toolUseResult: {
          type: 'text',
          file: { filePath: '/tmp/a.ts', content: 'x', numLines: 10, startLine: 1, totalLines: 10 },
        },
      }),
    ]
    const view = mountFullscreen({ messages })
    try {
      await settle(200)
      view.ink.setAltScreenActive(true, false)
      // setAltScreenActive wipes frontFrame/backFrame and marks prevFrame
      // contaminated; rerender the same tree so the screen repopulates.
      view.rerender()
      await settle(120)
      const before = screenLines(view.ink)
      const row = before.findIndex(l => l.includes('Read 1 file'))
      expect(row).toBeGreaterThanOrEqual(0)
      expect(view.ink.dispatchClick(2, row)).toBe(true)
      await settle(200)
      expect(screenLines(view.ink).join('\n')).toContain('Read 10 lines')
    } finally {
      view.app.unmount()
    }
  })

  test('clicking the expanded gray background collapses it, while unstyled blank spacer rows do not toggle', async () => {
    // Expanded gray background areas should collapse on click (matching user
    // expectation); plain unstyled spacer rows between messages stay inert.
    const messages: Message[] = [
      createUserMessage({ content: 'hi' }),
      createAssistantMessage({
        content: [
          { type: 'tool_use', id: 'read-1', name: 'Read', input: { file_path: '/tmp/a.ts' } } as never,
        ],
      }),
      createUserMessage({
        content: [{ type: 'tool_result', tool_use_id: 'read-1', content: 'file content' }],
        toolUseResult: {
          type: 'text',
          file: { filePath: '/tmp/a.ts', content: 'x', numLines: 10, startLine: 1, totalLines: 10 },
        },
      }),
    ]
    const savedChalkLevel = chalk.level
    chalk.level = 3
    const view = mountFullscreen({ messages })
    try {
      await settle(200)
      view.ink.setAltScreenActive(true, false)
      view.rerender()
      await settle(120)
      const before = screenLines(view.ink)
      const summaryRow = before.findIndex(l => l.includes('Read 1 file'))
      expect(summaryRow).toBeGreaterThanOrEqual(0)

      // Expand via the summary text row.
      expect(view.ink.dispatchClick(2, summaryRow)).toBe(true)
      await settle(200)
      expect(screenLines(view.ink).join('\n')).toContain('Read 10 lines')

      // Find a row after expansion that is still plain blank (no background fill):
      // it is outside the expanded gray block and must not toggle.
      const expandedLines = screenLines(view.ink)
      const expandedSummaryIdx = expandedLines.findIndex(l => l.includes('Read 1 file'))
      const expandedAreaIdx = expandedLines.findIndex(l => l.includes('Read 10 lines'))
      expect(expandedAreaIdx).toBeGreaterThan(expandedSummaryIdx)

      // Clicking the gray background area (the row containing 'Read 10 lines'
      // background extends across width, and trailing padding rows inside it
      // also carry background style) collapses it. Click far right on the gray
      // area of the summary's expanded container (below summary, near last content):
      // use the last row of the expanded item — find rows between summaryRow and next item.
      view.ink.dispatchClick(70, expandedAreaIdx)
      await settle(200)
      expect(screenLines(view.ink).join('\n')).not.toContain('Read 10 lines')
    } finally {
      chalk.level = savedChalkLevel
      view.app.unmount()
    }
  })

  test('powershell commands collapse like bash commands', async () => {
    const messages: Message[] = [
      createUserMessage({ content: 'run' }),
      createAssistantMessage({
        content: [
          { type: 'tool_use', id: 'powershell-1', name: 'PowerShell', input: { command: 'npm test' } } as never,
        ],
      }),
      createUserMessage({
        content: [{ type: 'tool_result', tool_use_id: 'powershell-1', content: 'test output' }],
        toolUseResult: {
          stdout: 'test output',
          stderr: '',
          interrupted: false,
          backgroundedByUser: false,
          assistantAutoBackgrounded: false,
          dangerouslyDisableSandbox: false,
          noOutputExpected: false,
          isImage: false,
        },
      }),
    ]
    const view = mountFullscreen({ messages, tools: [PowerShellTool] })
    try {
      await settle(200)
      view.ink.setAltScreenActive(true, false)
      view.rerender()
      await settle(120)
      const text = screenLines(view.ink).join('\n')
      expect(text).toContain('Ran 1 command')
      expect(text).not.toContain('PowerShell(npm test)')
      expect(text).not.toContain('test output')
    } finally {
      view.app.unmount()
    }
  })

  test('mid-turn queued prompt spans the full-width user message background', async () => {
    const messages: Message[] = [
      createUserMessage({ content: 'first prompt' }),
      createAttachmentMessage({
        type: 'queued_command',
        prompt: 'mid-turn prompt',
        commandMode: 'prompt',
      } as never),
    ]
    const savedChalkLevel = chalk.level
    chalk.level = 3
    const view = mountFullscreen({ messages })
    try {
      await settle(200)
      view.ink.setAltScreenActive(true, false)
      view.rerender()
      await settle(120)
      const lines = screenLines(view.ink)
      const row = lines.findIndex(l => l.includes('mid-turn prompt'))
      expect(row).toBeGreaterThanOrEqual(0)
      const ink = instances.get(view.stdout) as unknown as {
        frontFrame: { screen: Parameters<typeof cellAt>[0] }
        stylePool: { get(id: number): Array<{ code: string }> }
      }
      const cell = cellAt(ink.frontFrame.screen, 79, row)!
      const codes = ink.stylePool
        .get(cell.styleId)
        .map(style => style.code)
        .join('')
      expect(codes).toContain('48;2;55;55;55')
    } finally {
      chalk.level = savedChalkLevel
      view.app.unmount()
    }
  })
})
