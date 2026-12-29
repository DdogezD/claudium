import React, { type ReactNode } from 'react'
import { useExitOnCtrlCDWithKeybindings } from '../../hooks/useExitOnCtrlCDWithKeybindings.js'
import { Box, Text } from '../../ink.js'
import { ScreenHints, backHint } from '../design-system/DialogHints.js'

type Props = {
  instructions?: ReactNode
  onBack?: () => void
}

export function WizardNavigationFooter({
  instructions,
  onBack,
}: Props): ReactNode {
  const exitState = useExitOnCtrlCDWithKeybindings()
  const content =
    instructions !== undefined ? (
      instructions
    ) : (
      <ScreenHints
        hints={[
          { shortcut: '↑↓', action: 'navigate', kind: 'navigate' },
          { shortcut: 'Enter', action: 'select', kind: 'action' },
          onBack ? backHint({ onClick: onBack, context: 'Settings' }) : false,
        ]}
      />
    )
  return (
    <Box marginLeft={2} marginTop={1}>
      {exitState.pending ? (
        <Text dimColor>Press {exitState.keyName} again to exit</Text>
      ) : (
        content
      )}
    </Box>
  )
}
