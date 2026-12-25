import React, { useState } from 'react'
import ThemedText from './ThemedText.js'

type Props = {
  /** The key or chord to display (e.g., "ctrl+o", "Enter", "↑/↓") */
  shortcut: string
  /** The action the key performs (e.g., "expand", "select", "navigate") */
  action: string
  /** Whether to wrap the hint in parentheses. Default: false */
  parens?: boolean
  /** Whether to render the shortcut in bold. Default: false */
  bold?: boolean
  /** Word between shortcut and action. Default: "to". Use "for" for
   *  "? for shortcuts". */
  conjunction?: string
  /** Force dim (true) or normal (false). Default: inherit from the parent
   *  Text / HintBar. */
  dim?: boolean
  /**
   * When set, the hint becomes a clickable button (fullscreen mouse): hover
   * highlights it and a click fires the handler. Render it as a top-level
   * node (inside a Box, not nested in another Text) so Ink's hit-test can
   * find the hint's own rect.
   */
  onClick?: () => void
}

/**
 * Renders a keyboard shortcut hint like "ctrl+o to expand" or "(tab to toggle)"
 *
 * Wrap in `<Text dimColor>` for the common dim styling, or render inside a
 * `<HintBar>` (dialog input guides, footer hints) where dim/italic scope is
 * inherited so each hint can stay a top-level clickable node.
 *
 * @example
 * // Simple hint wrapped in dim Text
 * <Text dimColor><KeyboardShortcutHint shortcut="esc" action="cancel" /></Text>
 *
 * // With parentheses: "(ctrl+o to expand)"
 * <Text dimColor><KeyboardShortcutHint shortcut="ctrl+o" action="expand" parens /></Text>
 *
 * // With bold shortcut: "Enter to confirm" (Enter is bold)
 * <Text dimColor><KeyboardShortcutHint shortcut="Enter" action="confirm" bold /></Text>
 *
 * // Clickable hint: hover highlights, click invokes the action
 * <KeyboardShortcutHint shortcut="esc" action="cancel" onClick={handleCancel} />
 *
 * // Multiple hints with middot separator - use Byline
 * <Text dimColor>
 *   <Byline>
 *     <KeyboardShortcutHint shortcut="Enter" action="confirm" />
 *     <KeyboardShortcutHint shortcut="Esc" action="cancel" />
 *   </Byline>
 * </Text>
 */
export function KeyboardShortcutHint({
  shortcut,
  action,
  parens = false,
  bold = false,
  conjunction = 'to',
  dim,
  onClick,
}: Props): React.ReactNode {
  const [hover, setHover] = useState(false)
  const shortcutText = bold ? <ThemedText bold>{shortcut}</ThemedText> : shortcut
  const body = parens ? (
    <>
      ({shortcutText} {conjunction} {action})
    </>
  ) : (
    <>
      {shortcutText} {conjunction} {action}
    </>
  )

  if (!onClick) {
    return <ThemedText dimColor={dim}>{body}</ThemedText>
  }

  return (
    <ThemedText
      // Explicit dimColor/color beat a dim HintBar parent, so the hovered
      // hint can brighten while the rest of the bar stays dim. Underline is
      // reserved for links, so hover only brightens.
      dimColor={hover ? false : true}
      color={hover ? 'text' : undefined}
      wrap="truncate-end"
      onClick={() => onClick()}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
    >
      {body}
    </ThemedText>
  )
}
