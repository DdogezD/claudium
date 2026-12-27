import React, { type ReactNode, useState } from 'react'
import { Box, Text } from '../../../../ink.js'
import { useKeybinding } from '../../../../keybindings/useKeybinding.js'
import type { AgentDefinition } from '../../../../tools/AgentTool/loadAgentsDir.js'
import { ScreenHints } from '../../../design-system/DialogHints.js'
import TextInput from '../../../TextInput.js'
import { useWizard } from '../../../wizard/index.js'
import { WizardDialogLayout } from '../../../wizard/WizardDialogLayout.js'
import { validateAgentType } from '../../validateAgent.js'
import type { AgentWizardData } from '../types.js'

type Props = {
  existingAgents: AgentDefinition[]
}

export function TypeStep(_props: Props): ReactNode {
  const { goNext, goBack, updateWizardData, wizardData } =
    useWizard<AgentWizardData>()
  const [agentType, setAgentType] = useState(wizardData.agentType || '')
  const [error, setError] = useState<string | null>(null)
  const [cursorOffset, setCursorOffset] = useState(agentType.length)

  // Handle escape key - Go back to MethodStep
  // Use Settings context so 'n' key doesn't cancel (allows typing 'n' in input)
  useKeybinding('confirm:no', goBack, { context: 'Settings' })

  const handleSubmit = (value: string): void => {
    const trimmedValue = value.trim()
    const validationError = validateAgentType(trimmedValue)

    if (validationError) {
      setError(validationError)
      return
    }

    setError(null)
    updateWizardData({ agentType: trimmedValue })
    goNext()
  }

  return (
    <WizardDialogLayout
      subtitle="Agent type (identifier)"
      footerText={
        <ScreenHints
          hints={[
            {
              shortcut: 'Type',
              action: 'enter text',
              kind: 'action',
            },
            {
              shortcut: 'Enter',
              action: 'continue',
              kind: 'action',
              onClick: () => handleSubmit(agentType),
            },
            {
              keybinding: {
                action: 'confirm:no',
                context: 'Settings',
                fallback: 'Esc',
              },
              action: 'go back',
              kind: 'back',
              onClick: goBack,
            },
          ]}
        />
      }
    >
      <Box flexDirection="column">
        <Text>Enter a unique identifier for your agent:</Text>
        <Box marginTop={1}>
          <TextInput
            value={agentType}
            onChange={setAgentType}
            onSubmit={handleSubmit}
            placeholder="e.g., test-runner, tech-lead, etc"
            columns={60}
            cursorOffset={cursorOffset}
            onChangeCursorOffset={setCursorOffset}
            focus
            showCursor
          />
        </Box>

        {error && (
          <Box marginTop={1}>
            <Text color="error">{error}</Text>
          </Box>
        )}
      </Box>
    </WizardDialogLayout>
  )
}
