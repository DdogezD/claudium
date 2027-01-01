import * as React from 'react'
import {
  cancelHint,
  ScreenHints,
  scrollHint,
} from '../../components/design-system/DialogHints.js'

type Props = {
  /** Whether the answer body overflows its viewport. */
  scrollable: boolean
  /** The side question is still waiting for its first token. */
  loading?: boolean
  /** Dismiss the answer (same as Space/Enter/Escape). */
  onDismiss: () => void
}

/**
 * Key-hint footer for /btw: while the side question is loading it offers a
 * clickable cancel hint; once the answer arrives, a scroll hint (only when
 * the body overflows) plus the clickable dismiss hint.
 */
export function BtwFooter({
  scrollable,
  loading = false,
  onDismiss,
}: Props): React.ReactNode {
  if (loading) {
    return (
      <ScreenHints
        marginTop={1}
        hints={[cancelHint({ onClick: onDismiss })]}
      />
    )
  }
  return (
    <ScreenHints
      marginTop={1}
      hints={[
        scrollable && scrollHint(),
        {
          shortcut: 'Space/Enter/Esc',
          action: 'dismiss',
          kind: 'close',
          onClick: onDismiss,
        },
      ]}
    />
  )
}
