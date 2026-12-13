import { feature } from 'bun:bundle'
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
import { logEvent } from '../../services/analytics-stub.js'
import { type AppState, useAppState } from 'src/state/AppState.js'
import type { DOMElement } from '../../ink/dom.js'
import { useVoiceState } from '../../context/voice.js'
import type { VerificationStatus } from '../../hooks/useApiKeyVerification.js'
import { useIdeConnectionStatus } from '../../hooks/useIdeConnectionStatus.js'
import type { IDESelection } from '../../hooks/useIdeSelection.js'
import { useMainLoopModel } from '../../hooks/useMainLoopModel.js'
import { useVoiceEnabled } from '../../hooks/useVoiceEnabled.js'
import { Box, Text } from '../../ink.js'
import { useClaudeAiLimits } from '../../services/claudeAiLimitsHook.js'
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
  getSubscriptionType,
} from '../../utils/auth.js'
import type { AutoUpdaterResult } from '../../utils/autoUpdater.js'
import { getContextWindowForModel } from '../../utils/context.js'
import { resolveAppliedEffort } from '../../utils/effort.js'
import { getExternalEditor } from '../../utils/editor.js'
import { isEnvTruthy } from '../../utils/envUtils.js'
import { formatDuration } from '../../utils/format.js'
import { setEnvHookNotifier } from '../../utils/hooks/fileChangedWatcher.js'
import { toIDEDisplayName } from '../../utils/ide.js'
import { getMessagesAfterCompactBoundary } from '../../utils/messages.js'
import { formatTokenCount } from '../../utils/model/modelProfiles.js'
import { tokenCountForSubmittedContext } from '../../utils/tokens.js'
import { AutoUpdaterWrapper } from '../AutoUpdaterWrapper.js'
import { ConfigurableShortcutHint } from '../ConfigurableShortcutHint.js'
// import { IdeStatusIndicator } from '../IdeStatusIndicator.js'; // stripped
import { MemoryUsageIndicator } from '../MemoryUsageIndicator.js'
import { SentryErrorBoundary } from '../SentryErrorBoundary.js'
import { SandboxPromptFooterHint } from './SandboxPromptFooterHint.js'

/* eslint-disable @typescript-eslint/no-require-imports */
const VoiceIndicator: typeof import('./VoiceIndicator.js').VoiceIndicator =
  feature('VOICE_MODE')
    ? require('./VoiceIndicator.js').VoiceIndicator
    : () => null
/* eslint-enable @typescript-eslint/no-require-imports */

export const FOOTER_TEMPORARY_STATUS_TIMEOUT = 5000

const AUTO_COMPACT_NOTICE = '(Auto-compacting...)'

type Props = {
  apiKeyStatus: VerificationStatus
  autoUpdaterResult: AutoUpdaterResult | null
  isAutoUpdating: boolean
  debug: boolean
  verbose: boolean
  messages: Message[]
  onAutoUpdaterResult: (result: AutoUpdaterResult) => void
  onChangeIsUpdating: (isUpdating: boolean) => void
  ideSelection: IDESelection | undefined
  mcpClients?: MCPServerConnection[]
  isInputWrapped?: boolean
  isNarrow?: boolean
}

export function Notifications({
  apiKeyStatus,
  autoUpdaterResult,
  debug,
  isAutoUpdating,
  verbose,
  messages,
  onAutoUpdaterResult,
  onChangeIsUpdating,
  ideSelection,
  mcpClients,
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
  const mainLoopModel = useMainLoopModel()
  const pendingAutoCompact = useAppState(s => s.autoCompactNotice)
  const autoCompactNotice =
    pendingAutoCompact && isAutoCompactEnabled() ? pendingAutoCompact : undefined
  const isShowingCompactMessage = autoCompactNotice !== undefined
  const { status: ideStatus } = useIdeConnectionStatus(mcpClients)
  const notifications = useAppState(s => s.notifications)
  const { addNotification, removeNotification } = useNotifications()
  const claudeAiLimits = useClaudeAiLimits()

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

  // Check if we should show the IDE selection indicator
  const shouldShowIdeSelection =
    ideStatus === 'connected' &&
    (ideSelection?.filePath ||
      (ideSelection?.text && ideSelection.lineCount > 0))

  // Hide update installed message when showing IDE selection
  const shouldShowAutoUpdater =
    !shouldShowIdeSelection ||
    isAutoUpdating ||
    autoUpdaterResult?.status !== 'success'

  // Check if we're in overage mode for UI indicators
  const isInOverageMode = claudeAiLimits.isUsingOverage
  const subscriptionType = getSubscriptionType()
  const isTeamOrEnterprise =
    subscriptionType === 'team' || subscriptionType === 'enterprise'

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
      logEvent('tengu_external_editor_hint_shown', {})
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
          ideSelection={ideSelection}
          mcpClients={mcpClients}
          notifications={notifications}
          isInOverageMode={isInOverageMode ?? false}
          isTeamOrEnterprise={isTeamOrEnterprise}
          apiKeyStatus={apiKeyStatus}
          debug={debug}
          verbose={verbose}
          messages={messages}
          tokenUsage={tokenUsage}
          mainLoopModel={mainLoopModel}
          shouldShowAutoUpdater={shouldShowAutoUpdater}
          autoUpdaterResult={autoUpdaterResult}
          isAutoUpdating={isAutoUpdating}
          autoCompactNotice={autoCompactNotice}
          onAutoUpdaterResult={onAutoUpdaterResult}
          onChangeIsUpdating={onChangeIsUpdating}
        />
      </Box>
    </SentryErrorBoundary>
  )
}

function NotificationContent({
  ideSelection,
  mcpClients,
  notifications,
  isInOverageMode,
  isTeamOrEnterprise,
  apiKeyStatus,
  debug,
  verbose,
  messages,
  tokenUsage,
  mainLoopModel,
  shouldShowAutoUpdater,
  autoUpdaterResult,
  isAutoUpdating,
  autoCompactNotice,
  onAutoUpdaterResult,
  onChangeIsUpdating,
}: {
  ideSelection: IDESelection | undefined
  mcpClients?: MCPServerConnection[]
  notifications: {
    current: Notification | null
    queue: Notification[]
  }
  isInOverageMode: boolean
  isTeamOrEnterprise: boolean
  apiKeyStatus: VerificationStatus
  debug: boolean
  verbose: boolean
  messages: Message[]
  tokenUsage: number
  mainLoopModel: string
  shouldShowAutoUpdater: boolean
  autoUpdaterResult: AutoUpdaterResult | null
  isAutoUpdating: boolean
  autoCompactNotice: AppState['autoCompactNotice']
  onAutoUpdaterResult: (result: AutoUpdaterResult) => void
  onChangeIsUpdating: (isUpdating: boolean) => void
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

  // Voice state (VOICE_MODE builds only, runtime-gated by GrowthBook)
  const voiceState = feature('VOICE_MODE')
    ? // biome-ignore lint/correctness/useHookAtTopLevel: feature() is a compile-time constant
      useVoiceState(s => s.voiceState)
    : ('idle' as const)
  // biome-ignore lint/correctness/useHookAtTopLevel: feature() is a compile-time constant
  const voiceEnabled = feature('VOICE_MODE') ? useVoiceEnabled() : false
  const voiceError = feature('VOICE_MODE')
    ? // biome-ignore lint/correctness/useHookAtTopLevel: feature() is a compile-time constant
      useVoiceState(s => s.voiceError)
    : null
  const isBriefOnly =
    feature('KAIROS') || feature('KAIROS_BRIEF')
      ? // biome-ignore lint/correctness/useHookAtTopLevel: feature() is a compile-time constant
        useAppState(s => s.isBriefOnly)
      : false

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
  const isShowingCompactMessage = autoCompactNotice !== undefined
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

  // When voice is actively recording or processing, replace all
  // notifications with just the voice indicator.
  if (
    feature('VOICE_MODE') &&
    voiceEnabled &&
    (voiceState === 'recording' || voiceState === 'processing')
  ) {
    return <VoiceIndicator voiceState={voiceState} />
  }

  return (
    <>
      {/* IdeStatusIndicator stripped */}
      {notifications.current &&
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
      {isInOverageMode && !isTeamOrEnterprise && (
        <Box>
          <Text dimColor wrap="truncate">
            Now using extra usage
          </Text>
        </Box>
      )}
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
      {shouldShowAutoUpdater && (
        <AutoUpdaterWrapper
          verbose={verbose}
          onAutoUpdaterResult={onAutoUpdaterResult}
          autoUpdaterResult={autoUpdaterResult}
          isUpdating={isAutoUpdating}
          onChangeIsUpdating={onChangeIsUpdating}
          showSuccessMessage={!isShowingCompactMessage}
        />
      )}
      {feature('VOICE_MODE')
        ? voiceEnabled &&
          voiceError && (
            <Box>
              <Text color="error" wrap="truncate">
                {voiceError}
              </Text>
            </Box>
          )
        : null}
      <MemoryUsageIndicator />
      <SandboxPromptFooterHint />
      <Box ref={observeNoticePaint}>
        <Text wrap="truncate">
          <Text dimColor>{contextSize}</Text>
          {isShowingCompactMessage ? (
            <Text color="error">{` ${AUTO_COMPACT_NOTICE}`}</Text>
          ) : isAboveWarningThreshold && isProactiveAutoCompactEnabled() ? (
            <Text color="error">{' (Auto-compaction will occur soon)'}</Text>
          ) : displayUsage > 0 ? (
            <Text dimColor>{` (${lastStable.current.pct}% available)`}</Text>
          ) : null}
          <Text dimColor>{` · ${effortValue ?? 'auto'}`}</Text>
        </Text>
      </Box>
    </>
  )
}