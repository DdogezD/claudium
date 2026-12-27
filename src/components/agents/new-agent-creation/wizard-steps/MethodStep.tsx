import React, { type ReactNode } from 'react'
import { Box } from '../../../../ink.js'
import { Select } from '../../../CustomSelect/select.js'
import { ScreenHints } from '../../../design-system/DialogHints.js'
import { useWizard } from '../../../wizard/index.js'
import { WizardDialogLayout } from '../../../wizard/WizardDialogLayout.js'
import type { AgentWizardData } from '../types.js'

export function MethodStep(): ReactNode {
  const { goNext, goBack, updateWizardData, goToStep } =
    useWizard<AgentWizardData>()

  const methodOptions = [
    {
      label: 'Generate with Claudium (recommended)',
      value: 'generate',
    },
    {
      label: 'Manual configuration',
      value: 'manual',
    },
  ]

  return (
    <WizardDialogLayout
      subtitle="Creation method"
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
        <Select
          key="method-select"
          options={methodOptions}
          onChange={(value: string) => {
            const method = value as 'generate' | 'manual'
            updateWizardData({
              method,
              wasGenerated: method === 'generate',
            })

            // Dynamic navigation based on method
            if (method === 'generate') {
              goNext() // Go to GenerateStep (index 2)
            } else {
              goToStep(3) // Skip to TypeStep (index 3)
            }
          }}
          onCancel={() => goBack()}
        />
      </Box>
    </WizardDialogLayout>
  )
}