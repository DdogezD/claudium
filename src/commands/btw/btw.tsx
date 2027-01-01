import * as React from 'react'
import { useEffect, useRef, useState } from 'react'
import { useInterval } from 'usehooks-ts'
import type { CommandResultDisplay } from '../../commands.js'
import { Markdown } from '../../components/Markdown.js'
import { SpinnerGlyph } from '../../components/Spinner/SpinnerGlyph.js'
import { getSystemPrompt } from '../../constants/prompts.js'
import {
  useIsInsideModal,
  useModalOrTerminalSize,
  useModalScrollRef,
} from '../../context/modalContext.js'
import { getSystemContext, getUserContext } from '../../context.js'
import { useScrollCapabilities } from '../../hooks/useScrollCapabilities.js'
import { useTerminalSize } from '../../hooks/useTerminalSize.js'
import ScrollBox, {
  type ScrollBoxHandle,
} from '../../ink/components/ScrollBox.js'
import type { KeyboardEvent } from '../../ink/events/keyboard-event.js'
import { Box, Text } from '../../ink.js'
import type { LocalJSXCommandOnDone } from '../../types/command.js'
import type { Message } from '../../types/message.js'
import { createAbortController } from '../../utils/abortController.js'
import { saveGlobalConfig } from '../../utils/config.js'
import { errorMessage } from '../../utils/errors.js'
import {
  type CacheSafeParams,
  getLastCacheSafeParams,
} from '../../utils/forkedAgent.js'
import { getMessagesAfterCompactBoundary } from '../../utils/messages.js'
import type { ProcessUserInputContext } from '../../utils/processUserInput/processUserInput.js'
import { runSideQuestion } from '../../utils/sideQuestion.js'
import { asSystemPrompt } from '../../utils/systemPromptType.js'
import { BtwFooter } from './BtwFooter.js'

type BtwComponentProps = {
  question: string
  context: ProcessUserInputContext
  onDone: (
    result?: string,
    options?: { display?: CommandResultDisplay },
  ) => void
}

const CHROME_ROWS = 5
const OUTER_CHROME_ROWS = 6
const SCROLL_LINES = 3

function BtwSideQuestion({
  question,
  context,
  onDone,
}: BtwComponentProps): React.ReactNode {
  const [response, setResponse] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [spinnerTime, setSpinnerTime] = useState(0)
  const localScrollRef = useRef<ScrollBoxHandle>(null)
  // In the fullscreen modal slot, ScrollKeybindingHandler drives
  // modalScrollRef (wheel/PgUp/PgDn). Attach the answer body's ScrollBox to
  // it so those keys reach this scroll area instead of a null handle.
  const modalScrollRef = useModalScrollRef()
  const scrollRef = modalScrollRef ?? localScrollRef
  const { scrollable } = useScrollCapabilities(scrollRef)
  const insideModal = useIsInsideModal()
  const { rows } = useModalOrTerminalSize(useTerminalSize())

  // Animate spinner while loading
  useInterval(
    () => setSpinnerTime(t => t + 50),
    response || error ? null : 50,
  )

  function handleKeyDown(e: KeyboardEvent): void {
    if (
      e.key === 'escape' ||
      e.key === 'return' ||
      e.key === ' ' ||
      (e.ctrl && (e.key === 'c' || e.key === 'd'))
    ) {
      e.preventDefault()
      onDone(undefined, { display: 'skip' })
      return
    }
    if (e.key === 'up' || (e.ctrl && e.key === 'p')) {
      e.preventDefault()
      scrollRef.current?.scrollBy(-SCROLL_LINES)
    }
    if (e.key === 'down' || (e.ctrl && e.key === 'n')) {
      e.preventDefault()
      scrollRef.current?.scrollBy(SCROLL_LINES)
    }
  }

  useEffect(() => {
    const abortController = createAbortController()

    async function fetchResponse(): Promise<void> {
      try {
        const cacheSafeParams = await buildCacheSafeParams(context)
        const result = await runSideQuestion({ question, cacheSafeParams })

        if (!abortController.signal.aborted) {
          if (result.response) {
            setResponse(result.response)
          } else {
            setError('No response received')
          }
        }
      } catch (err) {
        if (!abortController.signal.aborted) {
          setError(errorMessage(err) || 'Failed to get response')
        }
      }
    }

    void fetchResponse()

    return () => {
      abortController.abort()
    }
  }, [question, context])

  // Modal rows already exclude the transcript peek and divider, and there is
  // no sibling prompt chrome below the pane. Keep the answer viewport small
  // enough that the question, footer and full scroll viewport always fit —
  // otherwise the modal's overflow clip hides the last lines and scrolling
  // bottoms out with content still unreachable.
  const maxContentHeight = Math.max(
    1,
    insideModal ? rows - CHROME_ROWS : rows - CHROME_ROWS - OUTER_CHROME_ROWS,
  )

  return (
    <Box
      flexDirection="column"
      paddingLeft={2}
      marginTop={1}
      tabIndex={0}
      autoFocus
      onKeyDown={handleKeyDown}
    >
      <Box>
        <Text color="warning" bold>
          /btw{' '}
        </Text>
        <Text dimColor>{question}</Text>
      </Box>
      <ScrollBox
        ref={scrollRef}
        startAtTop
        flexDirection="column"
        flexGrow={1}
        flexShrink={1}
        marginTop={1}
        marginLeft={2}
        maxHeight={maxContentHeight}
      >
        {error ? (
          <Text color="error">{error}</Text>
        ) : response ? (
          <Markdown>{response}</Markdown>
        ) : (
          <Box>
            <SpinnerGlyph
              time={spinnerTime}
              messageColor="warning"
              shimmerColor="warningShimmer"
            />
            <Text color="warning">Answering...</Text>
          </Box>
        )}
      </ScrollBox>
      <BtwFooter
        scrollable={scrollable}
        loading={!response && !error}
        onDismiss={() => onDone(undefined, { display: 'skip' })}
      />
    </Box>
  )
}

/**
 * Build CacheSafeParams for the side question fork.
 *
 * The preferred source is getLastCacheSafeParams — the exact
 * systemPrompt/userContext/systemContext bytes the main thread sent on its
 * last request (captured in stopHooks). Reusing them guarantees a byte-
 * identical prefix and thus a prompt cache hit. We pair these with the
 * current toolUseContext (for thinkingConfig/tools) and current messages
 * (for up-to-date context).
 *
 * Fallback (first turn before stop hooks fire, or prompt-suggestion
 * disabled): rebuild from scratch. This may miss the cache if the main loop
 * applied buildEffectiveSystemPrompt extras (--agent, --system-prompt,
 * --append-system-prompt, coordinator mode).
 */
function stripInProgressAssistantMessage(messages: Message[]): Message[] {
  const last = messages.at(-1)
  if (last?.type === 'assistant' && last.message.stop_reason === null) {
    return messages.slice(0, -1)
  }
  return messages
}

async function buildCacheSafeParams(
  context: ProcessUserInputContext,
): Promise<CacheSafeParams> {
  const forkContextMessages = getMessagesAfterCompactBoundary(
    stripInProgressAssistantMessage(context.messages),
  )
  const saved = getLastCacheSafeParams()
  if (saved) {
    return {
      systemPrompt: saved.systemPrompt,
      userContext: saved.userContext,
      systemContext: saved.systemContext,
      toolUseContext: context,
      forkContextMessages,
    }
  }
  const [rawSystemPrompt, userContext, systemContext] = await Promise.all([
    getSystemPrompt(
      context.options.tools,
      context.options.mainLoopModel,
      [],
      context.options.mcpClients,
    ),
    getUserContext(),
    getSystemContext(),
  ])
  return {
    systemPrompt: asSystemPrompt(rawSystemPrompt),
    userContext,
    systemContext,
    toolUseContext: context,
    forkContextMessages,
  }
}

export async function call(
  onDone: LocalJSXCommandOnDone,
  context: ProcessUserInputContext,
  args: string,
): Promise<React.ReactNode> {
  const question = args?.trim()

  if (!question) {
    onDone('Usage: /btw <your question>', { display: 'system' })
    return null
  }

  saveGlobalConfig(current => ({
    ...current,
    btwUseCount: current.btwUseCount + 1,
  }))

  return (
    <BtwSideQuestion question={question} context={context} onDone={onDone} />
  )
}
