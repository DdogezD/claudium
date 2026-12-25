import { afterEach, beforeEach, expect, test } from 'bun:test'
import React from 'react'
import { Writable } from 'node:stream'
import { renderSync } from '../../ink/root.js'
import instances from '../../ink/instances.js'
import type { ScrollBoxHandle } from '../../ink/components/ScrollBox.js'
import { AppStoreContext, getDefaultAppState } from '../../state/AppState.js'
import { createStore } from '../../state/store.js'
import { getMemoryFiles } from '../../utils/claudemd.js'
import { resetSettingsCache } from '../../utils/settings/settingsCache.js'
import { FullscreenLayout } from '../FullscreenLayout.js'
import { Messages } from '../Messages.js'
import {
  createAssistantMessage,
  createCompactBoundaryMessage,
  createUserMessage,
} from '../../utils/messages.js'
import type { Message } from '../../types/message.js'

;(globalThis as { MACRO?: unknown }).MACRO ??= {
  VERSION: '0.0.0-test',
  BUILD_TIME: 'test',
  PACKAGE_URL: 'test',
}

const savedEnv = new Map<string, string | undefined>()

beforeEach(async () => {
  for (const key of ['CLAUDE_CODE_NO_FLICKER', 'USER_TYPE', 'NODE_ENV']) {
    if (!savedEnv.has(key)) savedEnv.set(key, process.env[key])
  }
  process.env.CLAUDE_CODE_NO_FLICKER = '1'
  process.env.USER_TYPE = 'external'
  process.env.NODE_ENV = 'test'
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

type InkLike = {
  selection: {
    anchor: { col: number; row: number } | null
    focus: { col: number; row: number } | null
    isDragging: boolean
  }
  copySelectionNoClear(): string
  setAltScreenActive(active: boolean, mouseTracking?: boolean): void
  frontFrame: {
    screen: {
      width: number
      height: number
      cells: Int32Array
      charPool: { get(id: number): string }
    }
  }
}

function makeStdout(cols: number, rows: number): NodeJS.WriteStream {
  return Object.assign(
    new Writable({
      write(_c: unknown, _e: unknown, done: () => void) {
        done()
      },
    }),
    { columns: cols, rows, isTTY: true },
  ) as unknown as NodeJS.WriteStream
}

function screenLines(ink: InkLike): string[] {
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

function postCompactMessages(): Message[] {
  return [
    createUserMessage({ content: 'old prompt' }),
    createAssistantMessage({ content: 'old answer' }),
    createCompactBoundaryMessage('manual', 1000, undefined),
    createUserMessage({
      content: 'This session is being continued...',
      isCompactSummary: true,
      isVisibleInTranscriptOnly: true,
    }),
    createUserMessage({
      content:
        '<command-name>/compact</command-name>\n            <command-message>compact</command-message>\n            <command-args></command-args>',
    }),
    createUserMessage({
      content:
        '<local-command-stdout>\x1b[2mCompacted (ctrl+o to see full summary)\x1b[22m</local-command-stdout>',
    }),
    {
      type: 'attachment',
      uuid: 'att-file-1',
      timestamp: new Date().toISOString(),
      attachment: {
        type: 'file',
        filename: '/x/src/hooks/useTextInput.ts',
        displayPath: 'src/hooks/useTextInput.ts',
        content: {
          type: 'text',
          file: {
            filePath: '/x/src/hooks/useTextInput.ts',
            content: 'x',
            numLines: 542,
            startLine: 1,
            totalLines: 542,
          },
        },
      },
    } as never,
    {
      type: 'attachment',
      uuid: 'att-compact-ref-1',
      timestamp: new Date().toISOString(),
      attachment: {
        type: 'compact_file_reference',
        filename: '/x/src/components/PromptInput/PromptInput.tsx',
        displayPath: 'src/components/PromptInput/PromptInput.tsx',
      },
    } as never,
  ]
}

// The `⎿` gutter is chrome, not content: fullscreen drag-copy skips it for
// MessageResponse-backed tool rows (NoSelect). The local-command stdout row
// rendered its own `  ⎿  ` as plain Text, so a selection spanning the /compact
// output and the files restored below it copied one gutter but not the
// others — the connector looked glued to the command and detached from the
// tool lines.
test('fullscreen selection copy skips every post-compact connector gutter consistently', async () => {
  const stdout = makeStdout(90, 40)
  const store = createStore(getDefaultAppState())
  const scrollRef = React.createRef<ScrollBoxHandle>()
  const element = (
    <AppStoreContext.Provider value={store}>
      <FullscreenLayout
        scrollRef={scrollRef}
        scrollable={
          <Messages
            messages={postCompactMessages()}
            tools={[]}
            commands={[]}
            verbose={false}
            toolJSX={null}
            toolUseConfirmQueue={[]}
            inProgressToolUseIDs={new Set()}
            isMessageSelectorVisible={false}
            conversationId="compact-copy-test"
            screen="prompt"
            streamingToolUses={[]}
            isLoading={false}
            scrollRef={scrollRef}
            trackStickyPrompt={true}
          />
        }
        bottom={<></>}
      />
    </AppStoreContext.Provider>
  )
  const app = renderSync(element, {
    stdout,
    patchConsole: false,
    exitOnCtrlC: false,
  })
  const ink = instances.get(stdout) as unknown as InkLike
  try {
    await new Promise(r => setTimeout(r, 200))
    ink.setAltScreenActive(true, false)
    app.rerender(element)
    await new Promise(r => setTimeout(r, 200))

    const lines = screenLines(ink)
    const compactedRow = lines.findIndex(l => l.includes('Compacted ('))
    const lastAttachmentRow = lines.findIndex(l =>
      l.includes('src/components/PromptInput/PromptInput.tsx'),
    )
    expect(compactedRow).toBeGreaterThanOrEqual(0)
    expect(lastAttachmentRow).toBeGreaterThan(compactedRow)

    // Visually the connectors remain on every row.
    for (let row = compactedRow; row <= lastAttachmentRow; row++) {
      expect(lines[row]).toContain('⎿')
    }

    // But copying the span must not pick any of them up.
    ink.selection.anchor = { col: 0, row: compactedRow }
    ink.selection.focus = { col: 89, row: lastAttachmentRow }
    ink.selection.isDragging = false
    const copied = ink.copySelectionNoClear()
    expect(copied).toContain('Compacted (ctrl+o to see full summary)')
    expect(copied).toContain('Read src/hooks/useTextInput.ts (542 lines)')
    expect(copied).toContain(
      'Referenced file src/components/PromptInput/PromptInput.tsx',
    )
    expect(copied).not.toContain('⎿')
  } finally {
    app.unmount()
  }
})
