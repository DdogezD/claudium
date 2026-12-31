import React from 'react'
import type { ExitState } from '../../hooks/useExitOnCtrlCDWithKeybindings.js'
import {
  useKeybindingRegistrationVersion,
  useOptionalKeybindingContext,
} from '../../keybindings/KeybindingContext.js'
import {
  isKeyClaimed,
  useKeyClaimed,
} from '../../keybindings/keyOccupancy.js'
import type {
  KeybindingAction,
  KeybindingContextName,
} from '../../keybindings/types.js'
import { Box, Text, useInput } from '../../ink.js'
import {
  hasActiveTextCursor,
  useHasActiveTextCursor,
} from '../../ink/text-cursor-state.js'
import { ConfigurableShortcutHint } from '../ConfigurableShortcutHint.js'
import { Byline } from './Byline.js'
import { HintBar } from './HintBar.js'
import { KeyboardShortcutHint } from './KeyboardShortcutHint.js'

export type HintKind = 'navigate' | 'scroll' | 'action' | 'back' | 'close' | 'exit'

// Canonical hint order shared by every dialog and screen footer:
// navigation → scroll → primary/special actions → back → close/exit. Sorting
// is stable so callers keep their relative order within a kind.
const HINT_KIND_ORDER: Record<HintKind, number> = {
  navigate: 0,
  scroll: 1,
  action: 2,
  back: 3,
  close: 4,
  exit: 5,
}

export type HintSpec = {
  key?: string
  /** Literal shortcut text (e.g. "↑/↓", "Enter", "x"). */
  shortcut?: string
  /** Or resolve the shortcut from a configurable keybinding action. */
  keybinding?: {
    action: KeybindingAction
    context: KeybindingContextName
    fallback: string
  }
  action: string
  kind?: HintKind
  onClick?: () => void
  /** Overrides for the left-arrow back hint; defaults to auto-detect. */
  backKey?: BackKeySpec
}

export type HintEntry = HintSpec | false | null | undefined

const LEFT_KEY = 'left'

type LeftArrowOccupiedOptions = {
  /**
   * The caller knows the focused input has no draft (empty), so its caret
   * does no editing work and must not hold ← (e.g. ← returns to the team
   * lead while viewing a teammate with an empty steering input).
   */
  caretIsIdle?: boolean
}

function leftArrowOccupied(
  keybindingContext: ReturnType<typeof useOptionalKeybindingContext>,
  extraContexts: KeybindingContextName[],
  options: LeftArrowOccupiedOptions | undefined,
  caretActive: boolean,
  keyClaimed: boolean,
  registrationVersion: number,
): boolean {
  // Passed so React Compiler keys the memoized result on live keybinding
  // registrations; the value itself is not otherwise needed.
  void registrationVersion
  if ((!options?.caretIsIdle && caretActive) || keyClaimed) return true
  if (!keybindingContext) return false
  return keybindingContext.isKeystrokeOccupied(LEFT_KEY, extraContexts)
}

/**
 * Whether ← is currently claimed by another action (Tabs, ModelPicker,
 * Footer, Attachments, DiffDialog, ...) or a focused text input is editing.
 * When true, back hints must advertise Esc only and useBackKey must not fire.
 */
export function isLeftArrowOccupied(
  keybindingContext: ReturnType<typeof useOptionalKeybindingContext>,
  extraContexts: KeybindingContextName[] = [],
  options?: LeftArrowOccupiedOptions,
): boolean {
  return leftArrowOccupied(
    keybindingContext,
    extraContexts,
    options,
    hasActiveTextCursor(),
    isKeyClaimed(LEFT_KEY),
    0,
  )
}

/**
 * Hook variant of isLeftArrowOccupied for hint rows. Subscribes to keybinding
 * and runtime key claims so the hint flips when a modal's Tabs/ModelPicker
 * context or a value-cycling control mounts or unmounts. The reactive values
 * feed the result directly so React Compiler's memoization sees them as
 * dependencies instead of caching an impure global read.
 */
export function useLeftArrowOccupied(
  extraContexts: KeybindingContextName[] = [],
  options?: LeftArrowOccupiedOptions,
): boolean {
  const keybindingContext = useOptionalKeybindingContext()
  const caretActive = useHasActiveTextCursor()
  const keyClaimed = useKeyClaimed(LEFT_KEY)
  const registrationVersion = useKeybindingRegistrationVersion()
  return leftArrowOccupied(
    keybindingContext,
    extraContexts,
    options,
    caretActive,
    keyClaimed,
    registrationVersion,
  )
}

type BackKeySpec =
  | true
  | {
      /** Contexts to probe for ← occupancy in addition to active ones. */
      contexts?: KeybindingContextName[]
      /** Click handler wired to the rendered hint. */
      onClick?: () => void
    }

type DismissHintOptions = {
  onClick?: () => void
  /** Resolve the Esc shortcut from this binding spec. Defaults to confirm:no / Confirmation. */
  keybinding?: HintSpec['keybinding']
  /** Shorthand for a confirm:no binding in this context. */
  context?: KeybindingContextName
  /** Literal shortcut (e.g. "←") instead of a keybinding lookup. */
  shortcut?: string
}

function dismissHint(
  action: string,
  kind: HintKind,
  { onClick, keybinding, context, shortcut }: DismissHintOptions = {},
): HintSpec {
  if (shortcut !== undefined) {
    return { shortcut, action, kind, onClick }
  }
  return {
    keybinding: keybinding ?? {
      action: 'confirm:no',
      context: context ?? 'Confirmation',
      fallback: 'Esc',
    },
    action,
    kind,
    onClick,
  }
}

/**
 * Canonical close hint shared by every dialog and screen: "←/Esc to close"
 * when ← is free, degrading to "Esc to close" when ← is occupied.
 * Pass the keybinding/context that owns the Esc handler so a rebound key is
 * reflected here too.
 */
export function closeHint(options: DismissHintOptions = {}): HintSpec {
  return dismissHint('close', 'close', options)
}

/**
 * Canonical back hint for a nested view. ← and Esc are both "back" in our
 * design language, so the hint reads "←/Esc to go back" when ← is free and
 * degrades to "Esc to go back" when ← is claimed by another action (or a
 * text input is editing). The rendered shortcut resolves the configured Esc
 * binding (confirm:no) so rebinding Esc keeps the hint accurate.
 */
export function backHint(
  options: DismissHintOptions & { backKey?: BackKeySpec } = {},
): HintSpec {
  const { backKey, onClick, ...rest } = options
  const hint = dismissHint('go back', 'back', { ...rest, onClick })
  if (backKey === true || (backKey && typeof backKey === 'object')) {
    hint.backKey = backKey
  }
  return hint
}

/**
 * Canonical cancel hint for prompts that discard an operation (permission
 * rejection, abandoning edits). Renders "Esc to cancel".
 */
export function cancelHint(options: DismissHintOptions = {}): HintSpec {
  return dismissHint('cancel', 'close', options)
}

/**
 * Canonical hint for an Esc action that exits the process: "Esc to exit".
 */
export function exitHint(options: DismissHintOptions = {}): HintSpec {
  return dismissHint('exit', 'exit', options)
}

/**
 * Scroll hint for a scrollable surface. Only render when the surface can
 * scroll. Arrow keys scroll dialog bodies as a fallback when no child
 * component consumes them.
 */
export function scrollHint(
  options: {
    onClick?: () => void
    shortcut?: string
    action?: string
  } = {},
): HintSpec {
  const { onClick, shortcut = '↑/↓', action = 'scroll' } = options
  return {
    shortcut,
    action,
    kind: 'scroll',
    onClick,
  }
}

export function orderHints<T extends { kind?: HintKind }>(hints: T[]): T[] {
  return hints
    .map((hint, index) => ({ hint, index }))
    .sort(
      (a, b) =>
        HINT_KIND_ORDER[a.hint.kind ?? 'action'] -
          HINT_KIND_ORDER[b.hint.kind ?? 'action'] || a.index - b.index,
    )
    .map(({ hint }) => hint)
}

type DialogHintsProps = {
  hints: HintEntry[]
  exitState?: ExitState
  /** Render dim (default true). */
  dim?: boolean
  /** Render italic (default false; dialog guides pass true). */
  italic?: boolean
  marginTop?: number
  /** Override the pending Ctrl+C/D text (defaults to "Press X again to exit"). */
  pendingText?: (exitState: ExitState) => React.ReactNode
  /**
   * Contexts to probe for ← occupancy when rendering back/close hints. Most
   * callers pass none; dialogs pass their own context when ← is claimed there.
   */
  backKeyContexts?: KeybindingContextName[]
}

/**
 * Resolve ←/Esc display text for a back hint at render time. ← is only
 * advertised when free; the Esc side mirrors the configured binding.
 */
function useBackShortcut(
  keybinding: HintSpec['keybinding'],
  backKeyContexts: KeybindingContextName[],
  forceLeftBack = false,
): string {
  const keybindingContext = useOptionalKeybindingContext()
  const escText =
    keybindingContext && keybinding
      ? keybindingContext.getDisplayText(keybinding.action, keybinding.context) ??
        keybinding.fallback
      : (keybinding?.fallback ?? 'Esc')
  const caretActive = useHasActiveTextCursor()
  const leftOccupied = useLeftArrowOccupied(backKeyContexts)
  // forceLeftBack is for pages that themselves bind ← to this back action
  // (e.g. DiffDialog detail mode binds ← via diff:previousSource to go back).
  const leftBlocked = caretActive || (leftOccupied && !forceLeftBack)
  return leftBlocked ? escText : `←/${escText}`
}

function BackHint({ hint }: { hint: HintSpec }): React.ReactNode {
  const extra = hint.backKey && typeof hint.backKey === 'object'
    ? hint.backKey.contexts ?? []
    : []
  const shortcut = useBackShortcut(
    hint.keybinding,
    extra,
    hint.backKey === true,
  )
  return (
    <KeyboardShortcutHint
      shortcut={shortcut}
      action={hint.action}
      onClick={hint.onClick}
    />
  )
}


function AdaptiveCloseHint({ hint }: { hint: HintSpec }): React.ReactNode {
  const shortcut = useBackShortcut(hint.keybinding, [])
  return (
    <KeyboardShortcutHint
      shortcut={shortcut}
      action={hint.action}
      onClick={hint.onClick}
    />
  )
}

/**
 * One shared key-hint row for dialogs and screen footers:
 * - canonical order (navigation → scroll → action → back → close/exit)
 * - clickable hints call the same handler as the advertised key
 * - back hints adapt ←/Esc to whether ← is occupied
 * - Ctrl+C/D pending state shows the "Press X again to exit" text in place
 */

/**
 * True inside a Dialog, where Dialog itself owns the back/close key handlers.
 * Plain screen footers (DialogHints outside Dialog) handle them here.
 */
export const InsideDialogHintsContext = React.createContext(false)

export function DialogHints({
  hints,
  exitState,
  dim = true,
  italic = false,
  marginTop,
  pendingText,
  backKeyContexts = [],
  isActive = true,
}: DialogHintsProps & { isActive?: boolean }): React.ReactNode {
  const ordered = orderHints(hints.filter((h): h is HintSpec => !!h))
  const backSpec = ordered.find(h => h.kind === 'back')
  const closeSpec = ordered.find(h => h.kind === 'close')
  const insideDialog = React.useContext(InsideDialogHintsContext)

  const backTarget = backSpec?.onClick ?? closeSpec?.onClick
  // Standalone hint rows (non-Dialog pages) wire the keys they advertise.
  const closeTarget = closeSpec?.onClick ?? ordered.find(h => h.kind === 'exit')?.onClick
  useBackKey(backTarget ?? closeTarget ?? (() => {}), {
    isActive:
      isActive && !insideDialog && !exitState?.pending && (backTarget !== undefined || closeTarget !== undefined),
    context: 'Confirmation',
  })
  useInput(
    (input, key, event) => {
      if (input !== 'q' || key.ctrl || key.meta || hasActiveTextCursor()) return
      if (!closeSpec || !backSpec) return
      event.stopImmediatePropagation()
      ;(closeSpec.onClick ?? backSpec.onClick)?.()
    },
    { isActive: isActive && !insideDialog && !exitState?.pending && !!backSpec && !!closeSpec },
  )

  if (exitState?.pending) {
    return (
      <HintBar marginTop={marginTop} dim={dim} italic={italic}>
        {pendingText ? (
          pendingText(exitState)
        ) : (
          <Text>Press {exitState.keyName} again to exit</Text>
        )}
      </HintBar>
    )
  }

  // When a footer has both a back action and a close action, Esc belongs to
  // back (per ←/Esc = back design) and close is reachable via 'q'.
  const hasBackAndClose = !!backSpec && !!closeSpec
  const visible = hasBackAndClose
    ? ordered.map(h =>
        h.kind === 'close'
          ? { shortcut: 'q', action: h.action, kind: h.kind, onClick: h.onClick }
          : h,
      )
    : ordered
  if (visible.length === 0) return null

  return (
    <HintBar marginTop={marginTop} dim={dim} italic={italic}>
      <Byline>
        {visible.map((hint, index) => {
          const key = hint.key ?? `${hint.action}-${index}`
          if (hint.kind === 'back') {
            return (
              <BackHint
                key={key}
                hint={{
                  ...hint,
                  shortcut: undefined,
                  backKey:
                    hint.backKey ??
                    (backKeyContexts.length > 0
                      ? { contexts: backKeyContexts }
                      : undefined),
                }}
              />
            )
          }
          if (
            (hint.kind === 'close' || hint.kind === 'exit') &&
            !hint.shortcut
          ) {
            return (
              <AdaptiveCloseHint
                key={key}
                hint={{
                  ...hint,
                  shortcut: undefined,
                  keybinding: hint.keybinding ?? {
                    action: 'confirm:no',
                    context: 'Confirmation',
                    fallback: 'Esc',
                  },
                }}
              />
            )
          }
          if (hint.keybinding) {
            return (
              <ConfigurableShortcutHint
                key={key}
                action={hint.keybinding.action}
                context={hint.keybinding.context}
                fallback={hint.keybinding.fallback}
                description={hint.action}
                onClick={hint.onClick}
              />
            )
          }
          return (
            <KeyboardShortcutHint
              key={key}
              shortcut={hint.shortcut ?? ''}
              action={hint.action}
              onClick={hint.onClick}
            />
          )
        })}
      </Byline>
    </HintBar>
  )
}

/**
 * Left-arrow "back" activation for a screen/dialog. Only handles ← when it is
 * free of other keybindings and no text cursor is active, matching
 * backHint()'s advertised shortcut.
 */
export function useBackKey(
  handler: () => void,
  options: {
    isActive?: boolean
    context?: KeybindingContextName
  } = {},
): void {
  const { isActive = true, context = 'Confirmation' } = options
  const keybindingContext = useOptionalKeybindingContext()
  useInput(
    (_input, key, event) => {
      if (!key.leftArrow) return
      if (isLeftArrowOccupied(keybindingContext, [context])) return
      event.stopImmediatePropagation()
      handler()
    },
    { isActive },
  )
}

/**
 * Convenience wrapper for plain (non-dialog) screen footers that render a
 * hints row directly. Keeps clickable hints as top-level nodes and applies
 * the same canonical ordering.
 */
export function ScreenHints({
  hints,
  exitState,
  marginTop,
}: {
  hints: HintEntry[]
  exitState?: ExitState
  marginTop?: number
}): React.ReactNode {
  return (
    <Box>
      <DialogHints
        hints={hints}
        exitState={exitState}
        marginTop={marginTop}
      />
    </Box>
  )
}
