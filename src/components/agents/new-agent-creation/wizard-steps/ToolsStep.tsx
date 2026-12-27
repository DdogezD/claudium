import React, { type ReactNode } from 'react'
import type { Tools } from '../../../../Tool.js'
import { ScreenHints } from '../../../design-system/DialogHints.js'
import { useWizard } from '../../../wizard/index.js'
import { WizardDialogLayout } from '../../../wizard/WizardDialogLayout.js'
import { ToolSelector } from '../../ToolSelector.js'
import type { AgentWizardData } from '../types.js'

type Props = {
  tools: Tools
}

export function ToolsStep({ tools }: Props): ReactNode {
  const { goNext, goBack, updateWizardData, wizardData } =
    useWizard<AgentWizardData>()

  const handleComplete = (selectedTools: string[] | undefined): void => {
    updateWizardData({ selectedTools })
    goNext()
  }

  // Pass through undefined to preserve "all tools" semantic
  // ToolSelector will expand it internally for display purposes
  const initialTools = wizardData.selectedTools

  return (
    <WizardDialogLayout
      subtitle="Select tools"
      footerText={
        <ScreenHints
          hints={[
            { shortcut: '↑↓', action: 'navigate', kind: 'navigate' },
            { shortcut: 'Enter', action: 'toggle selection', kind: 'action' },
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
      <ToolSelector
        tools={tools}
        initialTools={initialTools}
        onComplete={handleComplete}
        onCancel={goBack}
      />
    </WizardDialogLayout>
  )
}
