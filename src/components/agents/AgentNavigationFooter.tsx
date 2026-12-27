import * as React from 'react'
import { useExitOnCtrlCDWithKeybindings } from '../../hooks/useExitOnCtrlCDWithKeybindings.js'
import { Box } from '../../ink.js'
import { DialogHints, type HintEntry } from '../design-system/DialogHints.js'

type Props = {
  hints?: HintEntry[]
  /** Legacy plain-text hint; ignored when `hints` is provided. */
  instructions?: string
}

const DEFAULT_HINTS: HintEntry[] = [
  { shortcut: '↑/↓', action: 'navigate', kind: 'navigate' },
  { shortcut: 'Enter', action: 'select', kind: 'action' },
  { shortcut: 'Esc', action: 'go back', kind: 'back' },
]

export function AgentNavigationFooter({
  hints,
  instructions,
}: Props): React.ReactNode {
  const exitState = useExitOnCtrlCDWithKeybindings()

  // Legacy callers pass a full sentence ("Press Enter or Esc to go back");
  // wrap it as one non-clickable hint so it still renders through the shared
  // bar and picks up the Ctrl+C/D pending state.
  const entries: HintEntry[] | undefined = hints
    ? hints
    : instructions
      ? [{ shortcut: '', action: instructions, kind: 'action' }]
      : DEFAULT_HINTS

  return (
    <Box marginLeft={2}>
      <DialogHints exitState={exitState} hints={entries} />
    </Box>
  )
}
