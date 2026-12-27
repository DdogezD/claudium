import React, { type ReactNode, useCallback, useState } from 'react'
import { Box, Text } from '../../../../ink.js'
import { useKeybinding } from '../../../../keybindings/useKeybinding.js'
import { editPromptInEditor } from '../../../../utils/promptEditor.js'
import { ScreenHints } from '../../../design-system/DialogHints.js'
import TextInput from '../../../TextInput.js'
import { useWizard } from '../../../wizard/index.js'
import { WizardDialogLayout } from '../../../wizard/WizardDialogLayout.js'
import type { AgentWizardData } from '../types.js'

export function DescriptionStep(): ReactNode {
  const { goNext, goBack, updateWizardData, wizardData } =
    useWizard<AgentWizardData>()
  const [whenToUse, setWhenToUse] = useState(wizardData.whenToUse || '')
  const [cursorOffset, setCursorOffset] = useState(whenToUse.length)
  const [error, setError] = useState<string | null>(null)

  // Handle escape key - use Settings context so 'n' key doesn't cancel (allows typing 'n' in input)
  useKeybinding('confirm:no', goBack, { context: 'Settings' })

  const handleExternalEditor = useCallback(async () => {
    const result = await editPromptInEditor(whenToUse)
    if (result.content !== null) {
      setWhenToUse(result.content)
      setCursorOffset(result.content.length)
    }
  }, [whenToUse])

  useKeybinding('chat:externalEditor', handleExternalEditor, {
    context: 'Chat',
  })

  const handleSubmit = (value: string): void => {
    const trimmedValue = value.trim()
    if (!trimmedValue) {
      setError('Description is required')
      return
    }

    setError(null)
    updateWizardData({ whenToUse: trimmedValue })
    goNext()
  }

  return (
    <WizardDialogLayout
      subtitle="Description (tell Claudium when to use this agent)"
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
              onClick: () => handleSubmit(whenToUse),
            },
            {
              keybinding: {
                action: 'chat:externalEditor',
                context: 'Chat',
                fallback: 'ctrl+g',
              },
              action: 'open in editor',
              kind: 'action',
              onClick: () => {
                void handleExternalEditor()
              },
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
        <Text>When should Claudium use this agent?</Text>

        <Box marginTop={1}>
          <TextInput
            value={whenToUse}
            onChange={setWhenToUse}
            onSubmit={handleSubmit}
            placeholder="e.g., use this agent after you're done writing code..."
            columns={80}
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