import * as React from 'react'
import { Suspense, use, useEffect, useRef, useState } from 'react'
import type { CommandResultDisplay } from '../commands.js'
import {
  useIsInsideModal,
  useModalOrTerminalSize,
  useModalScrollRef,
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
  scrollRef,
}: {
  resultPromise: Promise<ContextResult>
  scrollRef?: React.RefObject<ScrollBoxHandle | null>
}): React.ReactNode {
  const result = use(resultPromise)
  // Content resolves asynchronously after a short loading line; without this
  // reset the ScrollBox treats the height jump from a pinned-bottom viewport
  // as follow-scroll and snaps straight to the bottom of the report.
  useEffect(() => {
    scrollRef?.current?.scrollTo(0)
  }, [result, scrollRef])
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
  // Inside the fullscreen modal slot, attach our ScrollBox to REPL's
  // modalScrollRef so ScrollKeybindingHandler drives this view (and not the
  // transcript behind it). Outside the modal, own the ref locally.
  const modalScrollRef = useModalScrollRef()
  const localScrollRef = useRef<ScrollBoxHandle>(null)
  const scrollRef = modalScrollRef ?? localScrollRef

  // Start at the top of the report even when reusing a modal ScrollBox handle
  // that a previous modal scrolled away from 0 (and as content loads in).
  useEffect(() => {
    scrollRef.current?.scrollTo(0)
  }, [scrollRef])

  const handleClose = () => {
    onDone(undefined, { display: 'skip' })
  }

  // Cap the scroll viewport so tall context reports scroll inside the dialog
  // instead of growing past the modal clip. Use maxHeight (not fixed height)
  // so short reports don't pad a large empty block above the exit hint.
  // Fullscreen modal chrome: ▔ divider (1) + title (1) + gap (1) + hint gap (1) + hint (1) = 5.
  const chromeRows = insideModal ? 5 : 6
  const contentHeight = Math.max(3, rows - chromeRows)

  const handleKeyDown = (e: KeyboardEvent) => {
    const s = scrollRef.current
    if (!s) return
    const page = Math.max(1, Math.floor(contentHeight / 2))
    // Inside the fullscreen modal, ScrollKeybindingHandler already handles
    // paging and wheel (driving modalScrollRef via the keybinding system).
    // Only handle the keys it doesn't cover here so we don't scroll twice.
    if (!insideModal && (e.key === 'pageup' || e.key === 'wheelup')) {
      e.preventDefault()
      s.scrollBy(e.key === 'wheelup' ? -1 : -page)
    } else if (
      !insideModal &&
      (e.key === 'pagedown' || e.key === 'wheeldown')
    ) {
      e.preventDefault()
      s.scrollBy(e.key === 'wheeldown' ? 1 : page)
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
    } else if ((e.key === 'g' || e.key === 'G') && !e.ctrl && !e.meta) {
      e.preventDefault()
      if (e.shift || e.key === 'G') {
        s.scrollToBottom()
      } else {
        s.scrollTo(0)
      }
    }
  }

  return (
    <Box flexDirection="column" tabIndex={0} autoFocus onKeyDown={handleKeyDown}>
      <Dialog
        title="Context Usage"
        onCancel={handleClose}
        color="permission"
        // This view owns its ScrollBox (and arrow/g/G/paging keys below), so
        // skip Dialog's scroll wrapper to keep the ref in this component.
        scrollable={false}
        hints={[
          { keybinding: { action: 'confirm:no', context: 'Confirmation', fallback: 'Esc' }, action: 'exit', kind: 'close' as const, onClick: handleClose },
        ]}
      >
        <Box flexShrink={1} minHeight={0} maxHeight={contentHeight} flexDirection="column" overflow="hidden">
          <ScrollBox ref={scrollRef} flexDirection="column" flexGrow={1}>
            <Suspense fallback={<LoadingContext />}>
              <ContextContent resultPromise={resultPromise} scrollRef={scrollRef} />
            </Suspense>
          </ScrollBox>
        </Box>
      </Dialog>
    </Box>
  )
}
