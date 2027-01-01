import React, { useEffect } from 'react'
import {
  type ExitState,
  useExitOnCtrlCDWithKeybindings,
} from '../../hooks/useExitOnCtrlCDWithKeybindings.js'
import type { InputEvent } from '../../ink/events/input-event.js'
import { useStdin } from '../../ink.js'
import { jumpBy } from '../ScrollKeybindingHandler.js'
import {
  ScrollAreaContext,
  useIsInsideModal,
  useIsInsideScrollArea,
  useModalOrTerminalSize,
  useModalScrollRef,
} from '../../context/modalContext.js'
import { useTerminalSize } from '../../hooks/useTerminalSize.js'
import { useScrollCapabilities } from '../../hooks/useScrollCapabilities.js'
import ScrollBox from '../../ink/components/ScrollBox.js'
import { Box, Text } from '../../ink.js'
import { useInput } from '../../ink.js'
import { useKeybinding } from '../../keybindings/useKeybinding.js'
import { hasActiveTextCursor } from '../../ink/text-cursor-state.js'
import type { Theme } from '../../utils/theme.js'
import { ConfigurableShortcutHint } from '../ConfigurableShortcutHint.js'
import { Byline } from './Byline.js'
import {
  DialogHints,
  InsideDialogHintsContext,
  type HintEntry,
  type HintSpec,
  scrollHint,
  useBackKey,
  useLeftArrowOccupied,
} from './DialogHints.js'
import { HintBar } from './HintBar.js'
import { KeyboardShortcutHint } from './KeyboardShortcutHint.js'
import { Pane } from './Pane.js'


function DefaultCloseHintItem({ onClick }: { onClick: () => void }): React.ReactNode {
  const leftOccupied = useLeftArrowOccupied(['Confirmation'])
  return (
    <KeyboardShortcutHint
      shortcut={leftOccupied ? 'Esc' : '←/Esc'}
      action="close"
      onClick={onClick}
    />
  )
}

type DialogProps = {
  title: React.ReactNode
  subtitle?: React.ReactNode
  children: React.ReactNode
  onCancel: () => void
  color?: keyof Theme
  hideInputGuide?: boolean
  hideBorder?: boolean
  /** Custom input guide content. Receives exitState for Ctrl+C/D pending display. */
  inputGuide?: (exitState: ExitState) => React.ReactNode
  /**
   * Standard key-hint row. When provided, replaces inputGuide and renders the
   * hints in the shared canonical order (back → navigate → scroll → action →
   * close/exit), clickable when an onClick is supplied.
   */
  hints?: HintEntry[]
  /**
   * Wrap the body in a ScrollBox when inside the fullscreen modal slot, so
   * tall dialog content scrolls (↑/↓ fallback, plus wheel/PgUp/PgDn via
   * ScrollKeybindingHandler) instead of being clipped. Defaults to true;
   * skipped automatically when already inside a scroll area (e.g. a Tabs
   * tab). Pass false to clip.
   */
  scrollable?: boolean
  /**
   * Controls whether Dialog's built-in confirm:no (Esc/n) and app:exit/interrupt
   * (Ctrl-C/D) keybindings are active. Set to `false` while an embedded text
   * field is being edited so those keys reach the field instead of being
   * consumed by Dialog. TextInput has its own ctrl+c/d handlers (cancel on
   * press, delete-forward on ctrl+d with text). Defaults to `true`.
   */
  isCancelActive?: boolean
  /**
   * Go-back handler for a nested view. When provided (or when hints contains
   * a `back` entry with an onClick), ← and Esc both run this handler while ←
   * is unclaimed by another action; hints read "←/Esc to go back" (or "Esc"
   * when ← is occupied). Without it, Esc runs `onCancel` (close).
   */
  onBack?: () => void
}

export function Dialog({
  title,
  subtitle,
  children,
  onCancel,
  color = 'permission',
  hideInputGuide,
  hideBorder,
  inputGuide,
  hints,
  scrollable = true,
  isCancelActive = true,
  onBack,
}: DialogProps): React.ReactNode {
  const exitState = useExitOnCtrlCDWithKeybindings(
    undefined,
    undefined,
    isCancelActive,
  )

  const backHintEntry = hints?.find(
    (h): h is HintSpec => !!h && typeof h === 'object' && h.kind === 'back',
  )
  const closeHintEntry = hints?.find(
    (h): h is HintSpec => !!h && typeof h === 'object' && h.kind === 'close',
  )
  const hasBack = !!onBack || !!backHintEntry
  const backHandler = onBack ?? backHintEntry?.onClick
  const effectiveOnCancel = hasBack ? (backHandler ?? onCancel) : onCancel

  // Esc and ← both mean "back" for nested views (returning to the previous
  // screen) and close for root dialogs. When a footer also advertises close,
  // it shows "q to close" (rendered by DialogHints) and q closes here.
  useKeybinding('confirm:no', effectiveOnCancel, {
    context: 'Confirmation',
    isActive: isCancelActive,
  })

  useBackKey(effectiveOnCancel, {
    isActive: isCancelActive,
    context: 'Confirmation',
  })

  useInput(
    (input, key, event) => {
      if (input !== 'q' || key.ctrl || key.meta || hasActiveTextCursor()) return
      event.stopImmediatePropagation()
      ;(closeHintEntry?.onClick ?? onCancel)()
    },
    { isActive: isCancelActive && hasBack && !!closeHintEntry },
  )

  // Inside the fullscreen modal slot the pane's height is capped; without a
  // body cap a tall detail view pushes the input guide (key hints) past the
  // clip and the hints disappear. Reserve title, optional subtitle, the gap
  // before the body, and the guide's marginTop + row. Outside the modal the
  // terminal scrollback still reaches everything, so leave it alone.
  const insideModal = useIsInsideModal()
  const insideScrollArea = useIsInsideScrollArea()
  const modalScrollRef = useModalScrollRef()
  const { rows } = useModalOrTerminalSize(useTerminalSize())
  const ownsModalScroll =
    scrollable && insideModal && !!modalScrollRef && !insideScrollArea
  const { scrollable: modalScrollable } = useScrollCapabilities(
    ownsModalScroll ? modalScrollRef : undefined,
  )
  // ↑/↓ scroll the dialog body only when no child component consumed the key
  // (list selection, inputs, DOM onKeyDown handlers). App broadcasts
  // 'unhandledKey' after both the emitter and DOM dispatch pass.
  const { internal_eventEmitter } = useStdin()
  useEffect(() => {
    if (!ownsModalScroll || !modalScrollable) return
    const onUnhandledKey = (event: InputEvent): void => {
      const { key } = event
      if (key.ctrl || key.meta || key.shift) return
      if (!key.upArrow && !key.downArrow) return
      const s = modalScrollRef.current
      if (!s || s.getScrollHeight() <= s.getViewportHeight()) return
      event.stopImmediatePropagation()
      jumpBy(s, key.upArrow ? -1 : 1)
    }
    internal_eventEmitter.on('unhandledKey', onUnhandledKey as (event: unknown) => void)
    return () => {
      internal_eventEmitter.off('unhandledKey', onUnhandledKey as (event: unknown) => void)
    }
  }, [internal_eventEmitter, ownsModalScroll, modalScrollable, modalScrollRef])
  const headerRows = subtitle ? 2 : 1
  const guideRows = hideInputGuide ? 0 : 2
  const maxBodyRows = insideModal
    ? Math.max(1, rows - headerRows - 1 - guideRows)
    : undefined

  // Reflect scrollability in the hint row when this Dialog's body can scroll.
  const resolvedHints: HintEntry[] | undefined =
    hints &&
    modalScrollable &&
    !hints.some(h => !!h && typeof h === 'object' && h.kind === 'scroll')
      ? [scrollHint(), ...hints]
      : hints

  const defaultInputGuide = exitState.pending ? (
    <Text>Press {exitState.keyName} again to exit</Text>
  ) : (
    <Byline>
      <KeyboardShortcutHint shortcut="Enter" action="confirm" />
      <DefaultCloseHintItem onClick={onCancel} />
    </Byline>
  )

  const body =
    scrollable && insideModal && modalScrollRef && !insideScrollArea ? (
      <ScrollBox
        startAtTop
        ref={modalScrollRef}
        flexDirection="column"
        flexShrink={1}
        {...(maxBodyRows !== undefined ? { maxHeight: maxBodyRows } : {})}
      >
        <ScrollAreaContext.Provider value={true}>
          {children}
        </ScrollAreaContext.Provider>
      </ScrollBox>
    ) : (
      <Box
        flexDirection="column"
        // maxHeight={undefined} is NOT a no-op: style application treats a
        // present key with undefined as 0 (styles.ts `maxHeight ?? 0`),
        // collapsing the body to zero rows. Only pass the cap when set.
        {...(maxBodyRows !== undefined ? { maxHeight: maxBodyRows } : {})}
        {...(maxBodyRows !== undefined ? { overflow: 'hidden' as const } : {})}
      >
        {children}
      </Box>
    )

  const content = (
    <InsideDialogHintsContext value={true}>
      <Box flexDirection="column" gap={1}>
        <Box flexDirection="column">
          <Text bold color={color}>
            {title}
          </Text>
          {subtitle && <Text dimColor>{subtitle}</Text>}
        </Box>
        {body}
      </Box>
      {!hideInputGuide &&
        (resolvedHints ? (
          <DialogHints
            hints={resolvedHints}
            exitState={exitState}
            marginTop={1}
            italic
          />
        ) : (
          <HintBar marginTop={1} dim italic>
            {inputGuide ? inputGuide(exitState) : defaultInputGuide}
          </HintBar>
        ))}
    </InsideDialogHintsContext>
  )

  if (hideBorder) {
    return content
  }

  return <Pane color={color}>{content}</Pane>
}
