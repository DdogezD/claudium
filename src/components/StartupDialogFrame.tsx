import React from 'react'
import { AlternateScreen } from '../ink/components/AlternateScreen.js'
import { Box } from '../ink.js'
import {
  isFullscreenEnvEnabled,
  isMouseTrackingEnabled,
} from '../utils/fullscreen.js'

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
  if (!isFullscreenEnvEnabled()) return <>{children}</>
  return (
    <AlternateScreen mouseTracking={isMouseTrackingEnabled()}>
      <Box
        flexGrow={1}
        flexDirection="column"
        justifyContent="center"
        paddingX={2}
      >
        {children}
      </Box>
    </AlternateScreen>
  )
}
