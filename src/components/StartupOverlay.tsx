import React from 'react'
import { useAppState } from '../state/AppState.js'
import { useNotifications } from '../context/notifications.js'
import { useRegisterOverlay } from '../context/overlayContext.js'
import {
  usePromptOverlay,
  usePromptOverlayDialog,
} from '../context/promptOverlayContext.js'
import { useTerminalFocus } from '../ink/hooks/use-terminal-focus.js'
import { Box, Text, useInput } from '../ink.js'
import { hasActiveTextCursor } from '../ink/text-cursor-state.js'
import { getMemoryFiles } from '../utils/claudemd.js'
import { getGlobalConfig } from '../utils/config.js'
import {
  getActiveNotices,
  type StatusNoticeContext,
} from '../utils/statusNoticeDefinitions.js'
import type { AgentDefinitionsResult } from '../tools/AgentTool/loadAgentsDir.js'
import { KeyboardShortcutHint } from './design-system/KeyboardShortcutHint.js'

/**
 * Startup warnings and high/immediate notifications shown as a floating
 * panel above the prompt in fullscreen mode, instead of inline rows inside
 * the transcript LogoHeader or a truncated one-line footer notification.
 *
 * - Dismissed via Esc or clicking the dismiss hint.
 * - Registers as a modal overlay so Esc never leaks into PromptInput.
 * - Hidden while another modal/slash overlay is up, while a prompt is being
 *   typed (suggestions open), or while the terminal window is unfocused.
 */
export function StartupOverlay({
  agentDefinitions,
  isLoading,
}: {
  agentDefinitions?: AgentDefinitionsResult
  isLoading?: boolean
}): React.ReactNode {
  const currentNotification = useAppState(s => s.notifications.current)
  const { removeNotification } = useNotifications()
  const terminalFocused = useTerminalFocus()
  // Exclude our own 'startup-overlay' registration when checking whether
  // other modals are up (including it here would toggle in a loop).
  const isModalOverlayActive = useAppState(s => {
    for (const id of s.activeOverlays) {
      if (id !== 'startup-overlay') return true
    }
    return false
  })
  const suggestionsOverlay = usePromptOverlay()
  const dialogOverlay = usePromptOverlayDialog()

  const [noticesDismissed, setNoticesDismissed] = React.useState(false)
  const [dismissedNotificationKeys, setDismissedNotificationKeys] =
    React.useState<Set<string>>(() => new Set())

  const memoryFiles = React.use(getMemoryFiles())
  const noticeContext: StatusNoticeContext = {
    config: getGlobalConfig(),
    agentDefinitions,
    memoryFiles,
  }
  const activeNotices = getActiveNotices(noticeContext)
  const showNotices = !noticesDismissed && activeNotices.length > 0

  const showNotification =
    !!currentNotification &&
    currentNotification.priority === 'high' &&
    !dismissedNotificationKeys.has(currentNotification.key)

  const hasContent = showNotices || showNotification
  const suppressedByOtherUi =
    isModalOverlayActive ||
    (suggestionsOverlay?.suggestions.length ?? 0) > 0 ||
    dialogOverlay != null ||
    isLoading === true

  const dismissCurrent = () => {
    if (showNotification && currentNotification) {
      removeNotification(currentNotification.key)
      setDismissedNotificationKeys(prev => {
        const next = new Set(prev)
        next.add(currentNotification.key)
        return next
      })
      return
    }
    setNoticesDismissed(true)
  }

  const interactive = hasContent && !suppressedByOtherUi
  useRegisterOverlay('startup-overlay', interactive)

  useInput(
    (_input, key, event) => {
      if (!key.escape || hasActiveTextCursor()) return
      event.stopImmediatePropagation()
      dismissCurrent()
    },
    { isActive: interactive },
  )

  if (!hasContent || !terminalFocused || suppressedByOtherUi) return null

  const color =
    currentNotification && !showNotices && 'color' in currentNotification
      ? (currentNotification.color ?? 'warning')
      : 'warning'

  return (
    <Box
      position="absolute"
      bottom="100%"
      left={0}
      right={0}
      flexDirection="column"
      paddingBottom={1}
      opaque
    >
      <Box
        flexDirection="column"
        borderStyle="round"
        borderColor={color}
        paddingX={1}
        opaque
      >
        <Box justifyContent="space-between" tabIndex={0} onClick={dismissCurrent}>
          <Text bold color={color}>
            {showNotices ? 'Startup notices' : 'Notification'}
          </Text>
          <KeyboardShortcutHint shortcut="Esc" action="dismiss" />
        </Box>
        {showNotification && currentNotification && (
          <Box flexDirection="column" marginBottom={showNotices ? 1 : 0}>
            {'jsx' in currentNotification ? (
              currentNotification.jsx
            ) : (
              <Text color={currentNotification.color ?? 'warning'}>
                {currentNotification.text}
              </Text>
            )}
          </Box>
        )}
        {showNotices && (
          <Box flexDirection="column">
            {activeNotices.map(notice => (
              <React.Fragment key={notice.id}>
                {notice.render(noticeContext)}
              </React.Fragment>
            ))}
          </Box>
        )}
      </Box>
    </Box>
  )
}
