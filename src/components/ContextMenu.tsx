import * as React from 'react'
import { Suspense, use, useEffect, useRef, useState } from 'react'
import type { CommandResultDisplay } from '../commands.js'
import {
  useIsInsideModal,
  useModalOrTerminalSize,
} from '../context/modalContext.js'
import { useTerminalSize } from '../hooks/useTerminalSize.js'
import ScrollBox, { type ScrollBoxHandle } from '../ink/components/ScrollBox.js'
import type { KeyboardEvent } from '../ink/events/keyboard-event.js'
import { Box, Text } from '../ink.js'
import type { ToolUseContext } from '../Tool.js'
import { useRegisterOverlay } from '../context/overlayContext.js'
import { collectContextData } from '../commands/context/context-noninteractive.js'
import type { ContextData } from '../utils/analyzeContext.js'
import { errorMessage } from '../utils/errors.js'
import { Dialog } from './design-system/Dialog.js'
import { Spinner } from './Spinner.js'
import { ContextVisualization } from './ContextVisualization.js'

type Props = {
  context: ToolUseContext
  onDone: (
    result?: string,
    options?: { display?: CommandResultDisplay },
  ) => void
}

type ContextResult =
  | { ok: true; data: ContextData }
  | { ok: false; message: string }

export function createContextReportPromise(
  context: ToolUseContext,
  terminalWidth: number,
): Promise<ContextResult> {
  return collectContextData({ ...context, terminalWidth }).then(
    (data): ContextResult => ({ ok: true, data }),
    (error): ContextResult => ({ ok: false, message: errorMessage(error) }),
  )
}

function ContextContent({
  resultPromise,
}: {
  resultPromise: Promise<ContextResult>
}): React.ReactNode {
  const result = use(resultPromise)
  if ('message' in result) {
    return <Text color="error">Failed to analyze context: {result.message}</Text>
  }
  return <ContextVisualization data={result.data} />
}

function LoadingContext(): React.ReactNode {
  return (
    <Box flexDirection="row">
      <Spinner />
      <Text dimColor> Analyzing context…</Text>
    </Box>
  )
}

export function ContextMenu({ context, onDone }: Props): React.ReactNode {
  const { columns } = useModalOrTerminalSize(useTerminalSize())

  // Kick off the report when the menu opens — the dialog renders immediately
  // with a spinner, then swaps in the visualization once the analysis
  // resolves. The analysis is never awaited by the command itself (no main
  // loop output, no blocking submit).
  const [resultPromise] = useState<Promise<ContextResult>>(() =>
    createContextReportPromise(context, columns),
  )

  return (
    <ContextMenuView
      resultPromise={resultPromise}
      onDone={onDone}
    />
  )
}

type ContextMenuViewProps = {
  resultPromise: Promise<ContextResult>
  onDone: Props['onDone']
}

export function ContextMenuView({
  resultPromise,
  onDone,
}: ContextMenuViewProps): React.ReactNode {
  useRegisterOverlay('context-menu')
  const insideModal = useIsInsideModal()
  const { rows } = useModalOrTerminalSize(useTerminalSize())
  // In fullscreen modal mode, Dialog owns the ScrollBox (attached to modalScrollRef)
  // and automatically shows the ↑/↓ scroll hint when content overflows.
  // Outside fullscreen, keep a local ScrollBox for inline scrolling.
  const localScrollRef = useRef<ScrollBoxHandle>(null)
  const scrollRef = localScrollRef

  // Reset inline scroll position once the async report resolves so the loading
  // height -> report height jump doesn't auto-follow to the bottom.
  useEffect(() => {
    if (!insideModal) localScrollRef.current?.scrollTo(0)
  }, [insideModal, resultPromise])

  const handleClose = () => {
    onDone(undefined, { display: 'skip' })
  }

  const content = (
    <Suspense fallback={<LoadingContext />}>
      <ContextContent resultPromise={resultPromise} />
    </Suspense>
  )

  const handleKeyDown = (e: KeyboardEvent) => {
    if (insideModal) return
    const s = localScrollRef.current
    if (!s) return
    const page = Math.max(1, Math.floor(contentHeight / 2))
    if (e.key === 'pageup') {
      e.preventDefault()
      s.scrollBy(-page)
    } else if (e.key === 'pagedown') {
      e.preventDefault()
      s.scrollBy(page)
    } else if (e.key === 'up' || (e.ctrl && e.key === 'p')) {
      e.preventDefault()
      s.scrollBy(-1)
    } else if (e.key === 'down' || (e.ctrl && e.key === 'n')) {
      e.preventDefault()
      s.scrollBy(1)
    } else if (e.key === 'home') {
      e.preventDefault()
      s.scrollTo(0)
    } else if (e.key === 'end') {
      e.preventDefault()
      s.scrollToBottom()
    }
  }

  // Inline mode renders in the normal screen flow below the transcript and
  // prompt echo. Leave room for that chrome (banner, echo, divider, title)
  // plus the hint row so the hints stay on-screen; maxHeight lets short
  // reports shrink to their content instead of padding blank rows.
  const contentHeight = Math.max(3, rows - 11)

  if (insideModal) {
    return (
      <Box flexDirection="column" tabIndex={0} autoFocus>
        <Dialog
        title="Context Usage"
        onCancel={handleClose}
        color="permission"
        hints={[backHintCloseExit(handleClose)]}
      >
        {content}
        </Dialog>
      </Box>
    )
  }

  return (
    <Box flexDirection="column" tabIndex={0} autoFocus onKeyDown={handleKeyDown}>
      <Dialog
        title="Context Usage"
        onCancel={handleClose}
        color="permission"
        scrollable={false}
        hints={[
          { shortcut: '↑/↓', action: 'scroll', kind: 'scroll' as const },
          backHintCloseExit(handleClose),
        ]}
      >
        <ScrollBox
          ref={scrollRef}
          flexDirection="column"
          flexShrink={1}
          maxHeight={contentHeight}
        >
          {content}
        </ScrollBox>
      </Dialog>
    </Box>
  )
}

function backHintCloseExit(onClick: () => void) {
  return {
    keybinding: { action: 'confirm:no' as const, context: 'Confirmation' as const, fallback: 'Esc' },
    action: 'exit',
    kind: 'close' as const,
    onClick,
  }
}
