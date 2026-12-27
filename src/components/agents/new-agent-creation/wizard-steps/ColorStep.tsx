import React, { type ReactNode } from 'react'
import { Box } from '../../../../ink.js'
import { useKeybinding } from '../../../../keybindings/useKeybinding.js'
import type { AgentColorName } from '../../../../tools/AgentTool/agentColorManager.js'
import { ScreenHints } from '../../../design-system/DialogHints.js'
import { useWizard } from '../../../wizard/index.js'
import { WizardDialogLayout } from '../../../wizard/WizardDialogLayout.js'
import { ColorPicker } from '../../ColorPicker.js'
import type { AgentWizardData } from '../types.js'

export function ColorStep(): ReactNode {
  const { goNext, goBack, updateWizardData, wizardData } =
    useWizard<AgentWizardData>()

  useKeybinding('confirm:no', goBack, { context: 'Confirmation' })

  const handleConfirm = (color?: string): void => {
    updateWizardData({
      selectedColor: color,
      finalAgent: {
        agentType: wizardData.agentType!,
        whenToUse: wizardData.whenToUse!,
        getSystemPrompt: () => wizardData.systemPrompt!,
        tools: wizardData.selectedTools,
        ...(wizardData.selectedModel
          ? { model: wizardData.selectedModel }
          : {}),
        ...(wizardData.selectedModelEffort !== undefined
          ? { effort: wizardData.selectedModelEffort }
          : {}),
        ...(wizardData.selectedModelContext !== undefined
          ? { contextWindowTokens: wizardData.selectedModelContext }
          : {}),
        ...(color ? { color: color as AgentColorName } : {}),
        source: wizardData.location!,
      },
    })
    goNext()
  }

  return (
    <WizardDialogLayout
      subtitle="Choose background color"
      footerText={
        <ScreenHints
          hints={[
            { shortcut: '↑↓', action: 'navigate', kind: 'navigate' },
            { shortcut: 'Enter', action: 'select', kind: 'action' },
            {
              keybinding: {
                action: 'confirm:no',
                context: 'Confirmation',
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
      <Box>
        <ColorPicker
          agentName={wizardData.agentType || 'agent'}
          currentColor="automatic"
          onConfirm={handleConfirm}
        />
      </Box>
    </WizardDialogLayout>
  )
}
