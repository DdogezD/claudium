import React, { useContext } from 'react'
import { AlternateScreen } from '../ink/components/AlternateScreen.js'
import { TerminalSizeContext } from '../ink/components/TerminalSizeContext.js'
import { Box } from '../ink.js'
import {
  isFullscreenEnvEnabled,
  isMouseTrackingEnabled,
} from '../utils/fullscreen.js'

const FRAME_PADDING_X = 2

/**
 * Wraps pre-REPL startup dialogs (Onboarding, Trust, InvalidSettings,
 * InvalidConfig, ...) in an alternate-screen surface when fullscreen mode is
 * enabled, so they render as proper fullscreen dialogs instead of inline
 * output in the main terminal buffer. Exiting the dialog unmounts this frame
 * and restores the main screen before the REPL mounts its own alternate
 * screen.
 */
export function StartupDialogFrame({
  children,
}: {
  children: React.ReactNode
}): React.ReactNode {
  const size = useContext(TerminalSizeContext)
  if (!isFullscreenEnvEnabled()) return <>{children}</>
  // The padded box narrows the usable width; expose that content width so
  // children that size themselves from useTerminalSize() (Divider, the
  // resume picker, dialogs, …) fit instead of overflowing the padding and
  // wrapping their trailing columns onto the next row.
  const dialogSize = size
    ? {
        ...size,
        columns: Math.max(0, size.columns - FRAME_PADDING_X * 2),
      }
    : null
  return (
    <AlternateScreen mouseTracking={isMouseTrackingEnabled()}>
      <Box
        flexGrow={1}
        flexDirection="column"
        paddingX={FRAME_PADDING_X}
      >
        {dialogSize ? (
          <TerminalSizeContext.Provider value={dialogSize}>
            {children}
          </TerminalSizeContext.Provider>
        ) : (
          children
        )}
      </Box>
    </AlternateScreen>
  )
}
