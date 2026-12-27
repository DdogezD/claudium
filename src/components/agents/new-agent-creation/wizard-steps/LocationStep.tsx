import React, { type ReactNode } from 'react'
import { Box } from '../../../../ink.js'
import type { SettingSource } from '../../../../utils/settings/constants.js'
import { Select } from '../../../CustomSelect/select.js'
import { ScreenHints } from '../../../design-system/DialogHints.js'
import { useWizard } from '../../../wizard/index.js'
import { WizardDialogLayout } from '../../../wizard/WizardDialogLayout.js'
import type { AgentWizardData } from '../types.js'

export function LocationStep(): ReactNode {
  const { goNext, updateWizardData, cancel } = useWizard<AgentWizardData>()

  const locationOptions = [
    {
      label: 'Project (.claude/agents/)',
      value: 'projectSettings' as SettingSource,
    },
    {
      label: 'Personal (~/.claude/agents/)',
      value: 'userSettings' as SettingSource,
    },
  ]

  return (
    <WizardDialogLayout
      subtitle="Choose location"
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
              action: 'cancel',
              kind: 'close',
              onClick: cancel,
            },
          ]}
        />
      }
    >
      <Box>
        <Select
          key="location-select"
          options={locationOptions}
          onChange={(value: string) => {
            updateWizardData({ location: value as SettingSource })
            goNext()
          }}
          onCancel={() => cancel()}
        />
      </Box>
    </WizardDialogLayout>
  )
}
