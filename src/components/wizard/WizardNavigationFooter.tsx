import React, { type ReactNode } from 'react';
import { useExitOnCtrlCDWithKeybindings } from '../../hooks/useExitOnCtrlCDWithKeybindings.js';
import { Box, Text } from '../../ink.js';
import { ScreenHints } from '../design-system/DialogHints.js';
type Props = {
  instructions?: ReactNode;
};
export function WizardNavigationFooter({
  instructions = <ScreenHints hints={[
      { shortcut: '↑↓', action: 'navigate', kind: 'navigate' },
      { shortcut: 'Enter', action: 'select', kind: 'action' },
      { keybinding: { action: 'confirm:no', context: 'Confirmation', fallback: 'Esc' }, action: 'go back', kind: 'back' }
    ]} />
}: Props): ReactNode {
  const exitState = useExitOnCtrlCDWithKeybindings();
  return <Box marginLeft={2} marginTop={1}>
      {exitState.pending ? <Text dimColor>Press {exitState.keyName} again to exit</Text> : instructions}
    </Box>;
}
