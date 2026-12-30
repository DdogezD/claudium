import * as React from 'react'
import {
  ScreenHints,
  scrollHint,
} from '../../components/design-system/DialogHints.js'

type Props = {
  /** Whether the answer body overflows its viewport. */
  scrollable: boolean
  /** Dismiss the answer (same as Space/Enter/Escape). */
  onDismiss: () => void
}

/**
 * Key-hint footer for /btw answers: scroll hint only when the body
 * overflows, and a clickable dismiss hint wired to the same handler as the
 * advertised keys.
 */
export function BtwFooter({ scrollable, onDismiss }: Props): React.ReactNode {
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
