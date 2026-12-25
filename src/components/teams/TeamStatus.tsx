import * as React from 'react'
import { Text } from '../../ink.js'
import { useAppState } from '../../state/AppState.js'
import { useHintAction } from '../../keybindings/useHintAction.js'
import { KeyboardShortcutHint } from '../design-system/KeyboardShortcutHint.js'

type Props = {
  teamsSelected: boolean
  showHint: boolean
}

/**
 * Footer status indicator showing teammate count
 * Similar to BackgroundTaskStatus but for teammates
 */
export function TeamStatus({
  teamsSelected,
  showHint,
}: Props): React.ReactNode {
  const teamContext = useAppState(s => s.teamContext)
  const openTeams = useHintAction('footer:openSelected', 'Footer')

  // Derive teammate count from teamContext (no filesystem I/O needed)
  const totalTeammates = teamContext
    ? Object.values(teamContext.teammates).filter(t => t.name !== 'team-lead')
        .length
    : 0

  if (totalTeammates === 0) {
    return null
  }

  const statusText = `${totalTeammates} ${totalTeammates === 1 ? 'teammate' : 'teammates'}`

  return (
    <>
      <Text
        key={teamsSelected ? 'selected' : 'normal'}
        color="background"
        inverse={teamsSelected}
      >
        {statusText}
      </Text>
      {showHint && teamsSelected && (
        <>
          <Text dimColor> · </Text>
          <KeyboardShortcutHint
            shortcut="Enter"
            action="view"
            onClick={openTeams}
          />
        </>
      )}
    </>
  )
}
