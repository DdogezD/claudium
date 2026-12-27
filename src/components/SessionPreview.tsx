import type { UUID } from 'crypto'
import React, { useCallback, useRef } from 'react'
import {
  useIsInsideModal,
  useModalOrTerminalSize,
  useModalScrollRef,
} from '../context/modalContext.js'
import { useTerminalSize } from '../hooks/useTerminalSize.js'
import ScrollBox, { type ScrollBoxHandle } from '../ink/components/ScrollBox.js'
import { Box, Text } from '../ink.js'
import { useKeybinding } from '../keybindings/useKeybinding.js'
import { getAllBaseTools } from '../tools.js'
import type { LogOption } from '../types/logs.js'
import { formatRelativeTimeAgo } from '../utils/format.js'
import {
  getSessionIdFromLog,
  isLiteLog,
  loadFullLog,
} from '../utils/sessionStorage.js'
import { DialogHints } from './design-system/DialogHints.js'
import { LoadingState } from './design-system/LoadingState.js'
import { Messages } from './Messages.js'

type Props = {
  log: LogOption
  onExit: () => void
  onSelect: (log: LogOption) => void
}

export function SessionPreview({
  log,
  onExit,
  onSelect,
}: Props): React.ReactNode {
  // In the fullscreen modal the preview scrolls inside its own ScrollBox,
  // wired to REPL's modalScrollRef so wheel/PgUp/PgDn drive it.
  const insideModal = useIsInsideModal()
  const modalScrollRef = useModalScrollRef()
  const localScrollRef = useRef<ScrollBoxHandle>(null)
  const scrollRef = modalScrollRef ?? localScrollRef
  const { rows } = useModalOrTerminalSize(useTerminalSize())
  // Footer block is 4 rows (border + summary + hint row); leave title room.
  const contentHeight = Math.max(3, rows - 5)
  // fullLog holds the complete log with messages loaded.
  // The input `log` may be a "lite log" (empty messages array),
  // so we load the full messages on mount and store them here.
  const [fullLog, setFullLog] = React.useState<LogOption | null>(null)

  // Load full messages if this is a lite log
  React.useEffect(() => {
    setFullLog(null)
    if (isLiteLog(log)) {
      void loadFullLog(log).then(setFullLog)
    }
  }, [log])

  const isLoading = isLiteLog(log) && fullLog === null
  const displayLog = fullLog ?? log
  const conversationId = getSessionIdFromLog(displayLog) || ('' as UUID)

  // Get all base tools for preview (no permissions needed for read-only view)
  const tools = getAllBaseTools()

  // Handle keyboard input via keybindings
  useKeybinding('confirm:no', onExit, { context: 'Confirmation' })

  const handleSelect = useCallback(() => {
    onSelect(fullLog ?? log)
  }, [onSelect, fullLog, log])

  useKeybinding('confirm:yes', handleSelect, { context: 'Confirmation' })

  // Show loading state while fetching full log
  if (isLoading) {
    return (
      <Box flexDirection="column" padding={1}>
        <LoadingState message="Loading session…" />
        <DialogHints
          hints={[
            {
              keybinding: {
                action: 'confirm:no',
                context: 'Confirmation',
                fallback: 'Esc',
              },
              action: 'cancel',
              kind: 'close',
              onClick: onExit,
            },
          ]}
        />
      </Box>
    )
  }

  const messages = (
    <Messages
      messages={displayLog.messages}
      tools={tools}
      commands={[]}
      verbose={true}
      toolJSX={null}
      toolUseConfirmQueue={[]}
      inProgressToolUseIDs={new Set()}
      isMessageSelectorVisible={false}
      conversationId={conversationId}
      screen="transcript"
      streamingToolUses={[]}
      showAllInTranscript={true}
      isLoading={false}
    />
  )

  return (
    <Box flexDirection="column">
      {insideModal && modalScrollRef ? (
        <Box height={contentHeight}>
          <ScrollBox ref={scrollRef} flexDirection="column" flexGrow={1}>
            {messages}
          </ScrollBox>
        </Box>
      ) : (
        messages
      )}
      <Box
        flexShrink={0}
        flexDirection="column"
        borderTopDimColor
        borderBottom={false}
        borderLeft={false}
        borderRight={false}
        borderStyle="single"
        paddingLeft={2}
      >
        <Text>
          {formatRelativeTimeAgo(displayLog.modified)} ·{' '}
          {displayLog.messageCount} messages
          {displayLog.gitBranch ? ` · ${displayLog.gitBranch}` : ''}
        </Text>
        <DialogHints
          hints={[
            {
              shortcut: 'Enter',
              action: 'resume',
              kind: 'action',
              onClick: handleSelect,
            },
            {
              keybinding: {
                action: 'confirm:no',
                context: 'Confirmation',
                fallback: 'Esc',
              },
              action: 'cancel',
              kind: 'close',
              onClick: onExit,
            },
          ]}
        />
      </Box>
    </Box>
  )
}
