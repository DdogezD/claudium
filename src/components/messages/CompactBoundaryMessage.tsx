import * as React from 'react'
import { Box, Text } from '../../ink.js'
import { useShortcutDisplay } from '../../keybindings/useShortcutDisplay.js'
import { isFullscreenEnvEnabled } from '../../utils/fullscreen.js'

export function CompactBoundaryMessage(): React.ReactNode {
  const historyShortcut = useShortcutDisplay(
    'app:toggleTranscript',
    'Global',
    'ctrl+o',
  )

  return (
    <Box marginTop={1}>
      <Text dimColor>
        {isFullscreenEnvEnabled()
          ? '✻ Conversation compacted'
          : `✻ Conversation compacted (${historyShortcut} for history)`}
      </Text>
    </Box>
  )
}
