import * as React from 'react'
import {
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import {
  type Notification,
  useNotifications,
} from 'src/context/notifications.js'

import { useAppState } from 'src/state/AppState.js'
import type { DOMElement } from '../../ink/dom.js'
import type { VerificationStatus } from '../../hooks/useApiKeyVerification.js'
import type { IDESelection } from '../../hooks/useIdeSelection.js'
import { useMainLoopModel } from '../../hooks/useMainLoopModel.js'
import { Box, Text } from '../../ink.js'
import {
  calculateTokenWarningState,
  isAutoCompactEnabled,
  isProactiveAutoCompactEnabled,
} from '../../services/compact/autoCompact.js'
import type { MCPServerConnection } from '../../services/mcp/types.js'
import type { Message } from '../../types/message.js'
import {
  getApiKeyHelperElapsedMs,
  getConfiguredApiKeyHelper,
} from '../../utils/auth.js'
import { getContextWindowForModel } from '../../utils/context.js'
import { isFullscreenEnvEnabled } from '../../utils/fullscreen.js'
import { resolveAppliedEffort } from '../../utils/effort.js'
import { getExternalEditor } from '../../utils/editor.js'
import { formatDuration } from '../../utils/format.js'
import { setEnvHookNotifier } from '../../utils/hooks/fileChangedWatcher.js'
import { toIDEDisplayName } from '../../utils/ide.js'
import { getMessagesAfterCompactBoundary } from '../../utils/messages.js'
import { formatTokenCount } from '../../utils/model/modelProfiles.js'
import { tokenCountForSubmittedContext } from '../../utils/tokens.js'
import { ConfigurableShortcutHint } from '../ConfigurableShortcutHint.js'
// import { IdeStatusIndicator } from '../IdeStatusIndicator.js'; // stripped
import { SentryErrorBoundary } from '../SentryErrorBoundary.js'
import { SandboxPromptFooterHint } from './SandboxPromptFooterHint.js'

export const FOOTER_TEMPORARY_STATUS_TIMEOUT = 5000

const AUTO_COMPACT_NOTICE = '(Auto-compacting...)'

/**
 * Persistent context-window and reasoning-effort row. Extracted so the
 * fullscreen footer can render it in the footer line instead of inside the
 * 1-row absolute notification slot above the prompt.
 */
export function ContextStatus({
  messages,
  onOpen,
}: {
  messages: Message[]
  onOpen?: () => void
}): ReactNode {
  const [hover, setHover] = useState(false)
  const tokenUsage = useMemo(() => {
    const messagesForTokenCount = getMessagesAfterCompactBoundary(messages)
    // Count only what will actually be submitted on the next request: the
    // last response's input+cache baseline plus tool_results/user messages
    // added since. The model's own streaming output (thinking/text/tool_use)
    // is excluded — providers may strip it from replayed history, and
    // counting it (either raw usage or an estimate) made the footer jump up
    // while a thinking turn streamed and drop back on the next request.
    return tokenCountForSubmittedContext(messagesForTokenCount)
  }, [messages])

  // AppState-sourced model — same source as API requests. getMainLoopModel()
  // re-reads settings.json on every call, so another session's /model write
  // would leak into this session's display (anthropics/claude-code#37596).
  const mainLoopModel = useMainLoopModel()
  const pendingAutoCompact = useAppState(s => s.autoCompactNotice)
  const autoCompactNotice =
    pendingAutoCompact && isAutoCompactEnabled() ? pendingAutoCompact : undefined
  const isShowingCompactMessage = autoCompactNotice !== undefined

  const effortValue = resolveAppliedEffort(mainLoopModel, undefined)
  const displayWindow = formatTokenCount(getContextWindowForModel(mainLoopModel))
  // Keep the last nonzero usage across brief gaps at a compaction boundary.
  const lastStable = useRef({ usage: 0, pct: 100 })
  let isAboveWarningThreshold = false
  if (messages.length === 0) {
    lastStable.current = { usage: 0, pct: 100 }
  } else if (tokenUsage > 0) {
    const warningState = calculateTokenWarningState(tokenUsage, mainLoopModel)
    lastStable.current = { usage: tokenUsage, pct: warningState.percentLeft }
    isAboveWarningThreshold = warningState.isAboveWarningThreshold
  }
  const displayUsage = lastStable.current.usage
  const contextSize =
    displayUsage > 0 || isShowingCompactMessage
      ? `${formatTokenCount(displayUsage)}/${displayWindow}`
      : displayWindow
  const observeNoticePaint = useCallback(
    (node: DOMElement | null) => {
      if (!node || !autoCompactNotice) return
      let root = node
      while (root.parentNode) root = root.parentNode
      return root.observeTextPaint?.(
        node,
        AUTO_COMPACT_NOTICE,
        autoCompactNotice.onPainted,
      )
    },
    [autoCompactNotice],
  )

  // Hover paints one continuous gray band across the whole row. Relying on
  // per-segment `inverse` swaps each segment's own foreground into its
  // background (gray for the token count, red for the warning, default for
  // the separator space), leaving visible color resets and mismatched blocks.
  // Explicit theme colors keep every cell — including the space before the
  // warning — on the same band in any terminal. In normal state the space
  // stays uncolored so only the warning text itself is painted red.
  const highlighted = hover && !!onOpen
  return (
    <Box
      ref={observeNoticePaint}
      onClick={onOpen}
      onMouseEnter={onOpen ? () => setHover(true) : undefined}
      onMouseLeave={onOpen ? () => setHover(false) : undefined}
    >
      <Text
        wrap="truncate"
        backgroundColor={highlighted ? 'inactive' : undefined}
        color={highlighted ? 'inverseText' : undefined}
      >
        <Text dimColor={!highlighted}>{contextSize}</Text>
        {isShowingCompactMessage ? (
          <>
            <Text>{' '}</Text>
            <Text color={highlighted ? undefined : 'error'}>
              {AUTO_COMPACT_NOTICE}
            </Text>
          </>
        ) : isAboveWarningThreshold && isProactiveAutoCompactEnabled() ? (
          <>
            <Text>{' '}</Text>
            <Text color={highlighted ? undefined : 'error'}>
              {'(Auto-compaction will occur soon)'}
            </Text>
          </>
        ) : displayUsage > 0 ? (
          <Text dimColor={!highlighted}>{` (${lastStable.current.pct}% available)`}</Text>
        ) : null}
        <Text dimColor={!highlighted}>{` · ${effortValue ?? 'auto'}`}</Text>
      </Text>
    </Box>
  )
}

type Props = {
  apiKeyStatus: VerificationStatus
  debug: boolean
  verbose: boolean
  messages: Message[]
  ideSelection: IDESelection | undefined
  mcpClients?: MCPServerConnection[]
  isInputWrapped?: boolean
  isNarrow?: boolean
}

export function Notifications({
  apiKeyStatus,
  debug,
  verbose,
  messages,
  isInputWrapped = false,
  isNarrow = false,
}: Props): ReactNode {
  const tokenUsage = useMemo(() => {
    const messagesForTokenCount = getMessagesAfterCompactBoundary(messages)
    // Count only what will actually be submitted on the next request: the
    // last response's input+cache baseline plus tool_results/user messages
    // added since. The model's own streaming output (thinking/text/tool_use)
    // is excluded — providers may strip it from replayed history, and
    // counting it (either raw usage or an estimate) made the footer jump up
    // while a thinking turn streamed and drop back on the next request.
    return tokenCountForSubmittedContext(messagesForTokenCount)
  }, [messages])

  // AppState-sourced model — same source as API requests. getMainLoopModel()
  // re-reads settings.json on every call, so another session's /model write
  // would leak into this session's display (anthropics/claude-code#37596).
  const pendingAutoCompact = useAppState(s => s.autoCompactNotice)
  const autoCompactNotice =
    pendingAutoCompact && isAutoCompactEnabled() ? pendingAutoCompact : undefined
  const isShowingCompactMessage = autoCompactNotice !== undefined
  const notifications = useAppState(s => s.notifications)
  const { addNotification, removeNotification } = useNotifications()

  // Register env hook notifier for CwdChanged/FileChanged feedback
  useEffect(() => {
    setEnvHookNotifier((text, isError) => {
      addNotification({
        key: 'env-hook',
        text,
        color: isError ? 'error' : undefined,
        priority: isError ? 'medium' : 'low',
        timeoutMs: isError ? 8000 : 5000,
      })
    })
    return () => setEnvHookNotifier(null)
  }, [addNotification])

  // Check if the external editor hint should be shown
  const editor = getExternalEditor()
  const shouldShowExternalEditorHint =
    isInputWrapped &&
    !isShowingCompactMessage &&
    apiKeyStatus !== 'invalid' &&
    apiKeyStatus !== 'missing' &&
    editor !== undefined

  // Show external editor hint as notification when input is wrapped
  useEffect(() => {
    if (shouldShowExternalEditorHint && editor) {
      addNotification({
        key: 'external-editor-hint',
        jsx: (
          <Text dimColor>
            <ConfigurableShortcutHint
              action="chat:externalEditor"
              context="Chat"
              fallback="ctrl+g"
              description={`edit in ${toIDEDisplayName(editor)}`}
            />
          </Text>
        ),
        priority: 'immediate',
        timeoutMs: 5000,
      })
    } else {
      removeNotification('external-editor-hint')
    }
  }, [
    shouldShowExternalEditorHint,
    editor,
    addNotification,
    removeNotification,
  ])

  return (
    <SentryErrorBoundary>
      <Box
        flexDirection="column"
        alignItems={isNarrow ? 'flex-start' : 'flex-end'}
        flexShrink={0}
        overflowX="hidden"
      >
        <NotificationContent
          notifications={notifications}
          apiKeyStatus={apiKeyStatus}
          debug={debug}
          verbose={verbose}
          tokenUsage={tokenUsage}
        />
      </Box>
    </SentryErrorBoundary>
  )
}

function NotificationContent({
  notifications,
  apiKeyStatus,
  debug,
  verbose,
  tokenUsage,
}: {
  notifications: {
    current: Notification | null
    queue: Notification[]
  }
  apiKeyStatus: VerificationStatus
  debug: boolean
  verbose: boolean
  tokenUsage: number
}): ReactNode {
  // Poll apiKeyHelper inflight state to show slow-helper notice.
  // Gated on configuration — most users never set apiKeyHelper, so the
  // effect is a no-op for them (no interval allocated).
  const [apiKeyHelperSlow, setApiKeyHelperSlow] = useState<string | null>(null)
  useEffect(() => {
    if (!getConfiguredApiKeyHelper()) return
    const interval = setInterval(
      (setSlow: React.Dispatch<React.SetStateAction<string | null>>) => {
        const ms = getApiKeyHelperElapsedMs()
        const next = ms >= 10_000 ? formatDuration(ms) : null
        setSlow(prev => (next === prev ? prev : next))
      },
      1000,
      setApiKeyHelperSlow,
    )
    return () => clearInterval(interval)
  }, [])

  return (
    <>
      {/* IdeStatusIndicator stripped */}
      {notifications.current &&
        !(isFullscreenEnvEnabled() && notifications.current.priority === 'high') &&
        ('jsx' in notifications.current ? (
          <Text wrap="truncate" key={notifications.current.key}>
            {notifications.current.jsx}
          </Text>
        ) : (
          <Text
            color={notifications.current.color}
            dimColor={!notifications.current.color}
            wrap="truncate"
          >
            {notifications.current.text}
          </Text>
        ))}
      {apiKeyHelperSlow && (
        <Box>
          <Text color="warning" wrap="truncate">
            apiKeyHelper is taking a while{' '}
          </Text>
          <Text dimColor wrap="truncate">
            ({apiKeyHelperSlow})
          </Text>
        </Box>
      )}
      {(apiKeyStatus === 'invalid' || apiKeyStatus === 'missing') && (
        <Box>
          <Text color="error" wrap="truncate">
            {'No API key · Set ANTHROPIC_API_KEY or ANTHROPIC_AUTH_TOKEN'}
          </Text>
        </Box>
      )}
      {apiKeyStatus === 'conflict' && (
        <Box>
          <Text color="error" wrap="truncate">
            {'Both credentials set · Unset ANTHROPIC_API_KEY or ANTHROPIC_AUTH_TOKEN'}
          </Text>
        </Box>
      )}
      {debug && (
        <Box>
          <Text color="warning" wrap="truncate">
            Debug mode
          </Text>
        </Box>
      )}
      {apiKeyStatus !== 'invalid' &&
        apiKeyStatus !== 'missing' &&
        apiKeyStatus !== 'conflict' &&
        verbose && (
          <Box>
            <Text dimColor wrap="truncate">
              {tokenUsage} tokens
            </Text>
          </Box>
        )}
      <SandboxPromptFooterHint />
    </>
  )
}