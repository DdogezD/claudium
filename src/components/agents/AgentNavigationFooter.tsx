import * as React from 'react'
import { useExitOnCtrlCDWithKeybindings } from '../../hooks/useExitOnCtrlCDWithKeybindings.js'
import { Box } from '../../ink.js'
import { DialogHints, type HintEntry, backHint } from '../design-system/DialogHints.js'

type Props = {
  hints?: HintEntry[]
  /** Legacy plain-text hint; ignored when `hints` is provided. */
  instructions?: string
  onBack?: () => void
}

export function AgentNavigationFooter({
  hints,
  instructions,
  onBack,
}: Props): React.ReactNode {
  const exitState = useExitOnCtrlCDWithKeybindings()

  const defaultHints: HintEntry[] = [
    { shortcut: '↑/↓', action: 'navigate', kind: 'navigate' },
    { shortcut: 'Enter', action: 'select', kind: 'action' },
    onBack ? backHint({ onClick: onBack }) : false,
  ]

  // Legacy callers pass a full sentence ("Press Enter or Esc to go back");
  // wrap it as one non-clickable hint so it still renders through the shared
  // bar and picks up the Ctrl+C/D pending state.
  const entries: HintEntry[] | undefined = hints
    ? hints
    : instructions
      ? [{ shortcut: '', action: instructions, kind: 'action' }]
      : defaultHints

  return (
    <Box marginLeft={2}>
      <DialogHints exitState={exitState} hints={entries} />
    </Box>
  )
}
