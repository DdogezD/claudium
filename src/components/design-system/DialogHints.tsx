import React from 'react'
import type { ExitState } from '../../hooks/useExitOnCtrlCDWithKeybindings.js'
import type {
  KeybindingAction,
  KeybindingContextName,
} from '../../keybindings/types.js'
import { Box, Text } from '../../ink.js'
import { ConfigurableShortcutHint } from '../ConfigurableShortcutHint.js'
import { Byline } from './Byline.js'
import { HintBar } from './HintBar.js'
import { KeyboardShortcutHint } from './KeyboardShortcutHint.js'

export type HintKind = 'navigate' | 'action' | 'back' | 'close' | 'exit'

// Canonical hint order shared by every dialog and screen footer:
// navigation → primary/special actions → back → close/exit. Sorting is
// stable so callers keep their relative order within a kind.
const HINT_KIND_ORDER: Record<HintKind, number> = {
  navigate: 0,
  action: 1,
  back: 2,
  close: 3,
  exit: 4,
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
}

export type HintEntry = HintSpec | false | null | undefined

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
 * Canonical close hint shared by every dialog and screen: "Esc to close".
 * Pass the keybinding/context that owns the Esc handler so a rebound key is
 * reflected here too.
 */
export function closeHint(options: DismissHintOptions = {}): HintSpec {
  return dismissHint('close', 'close', options)
}

/**
 * Canonical back hint for a nested view: "Esc to go back" by default, or
 * "← to go back" when the screen also/only binds the left arrow to back.
 */
export function backHint(options: DismissHintOptions = {}): HintSpec {
  return dismissHint('go back', 'back', options)
}

/**
 * Canonical cancel hint for prompts that discard an operation (permission
 * rejection, abandoning edits). Renders "Esc to cancel".
 */
export function cancelHint(options: DismissHintOptions = {}): HintSpec {
  return dismissHint('cancel', 'close', options)
}

/** Canonical hint for an Esc action that exits the process: "Esc to exit". */
export function exitHint(options: DismissHintOptions = {}): HintSpec {
  return dismissHint('exit', 'exit', options)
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
}

/**
 * One shared key-hint row for dialogs and screen footers:
 * - canonical order (navigation → action → back → close/exit)
 * - clickable hints call the same handler as the advertised key
 * - Ctrl+C/D pending state shows the "Press X again to exit" text in place
 */
export function DialogHints({
  hints,
  exitState,
  dim = true,
  italic = false,
  marginTop,
  pendingText,
}: DialogHintsProps): React.ReactNode {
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

  const visible = orderHints(hints.filter((h): h is HintSpec => !!h))
  if (visible.length === 0) return null

  return (
    <HintBar marginTop={marginTop} dim={dim} italic={italic}>
      <Byline>
        {visible.map((hint, index) => {
          const key = hint.key ?? `${hint.action}-${index}`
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
