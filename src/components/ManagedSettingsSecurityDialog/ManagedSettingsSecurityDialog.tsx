import React from 'react'
import { useExitOnCtrlCDWithKeybindings } from '../../hooks/useExitOnCtrlCDWithKeybindings.js'
import { Box, Text } from '../../ink.js'
import { useKeybinding } from '../../keybindings/useKeybinding.js'
import type { SettingsJson } from '../../utils/settings/types.js'
import { Select } from '../CustomSelect/index.js'
import { ScreenHints } from '../design-system/DialogHints.js'
import { PermissionDialog } from '../permissions/PermissionDialog.js'
import {
  extractDangerousSettings,
  formatDangerousSettingsList,
} from './utils.js'

type Props = {
  settings: SettingsJson
  onAccept: () => void
  onReject: () => void
}

export function ManagedSettingsSecurityDialog({
  settings,
  onAccept,
  onReject,
}: Props): React.ReactNode {
  const dangerous = extractDangerousSettings(settings)
  const settingsList = formatDangerousSettingsList(dangerous)

  const exitState = useExitOnCtrlCDWithKeybindings()

  useKeybinding('confirm:no', onReject, { context: 'Confirmation' })

  function onChange(value: 'accept' | 'exit'): void {
    if (value === 'exit') {
      onReject()
      return
    }
    onAccept()
  }

  return (
    <PermissionDialog
      color="warning"
      titleColor="warning"
      title="Managed settings require approval"
    >
      <Box flexDirection="column" gap={1} paddingTop={1}>
        <Text>
          Your organization has configured managed settings that could allow
          execution of arbitrary code or interception of your prompts and
          responses.
        </Text>

        <Box flexDirection="column">
          <Text dimColor>Settings requiring approval:</Text>
          {settingsList.map((item, index) => (
            <Box key={index} paddingLeft={2}>
              <Text>
                <Text dimColor>· </Text>
                <Text>{item}</Text>
              </Text>
            </Box>
          ))}
        </Box>

        <Text>
          Only accept if you trust your organization&apos;s IT administration
          and expect these settings to be configured.
        </Text>

        <Select
          options={[
            { label: 'Yes, I trust these settings', value: 'accept' },
            { label: 'No, exit Claudium', value: 'exit' },
          ]}
          onChange={value => onChange(value as 'accept' | 'exit')}
          onCancel={() => onChange('exit')}
        />

        <ScreenHints
          exitState={exitState}
          hints={[
            {
              shortcut: 'Enter',
              action: 'confirm',
              kind: 'action',
              onClick: () => onChange('accept'),
            },
            {
              shortcut: 'Esc',
              action: 'exit',
              kind: 'close',
              onClick: () => onChange('exit'),
            },
          ]}
        />
      </Box>
    </PermissionDialog>
  )
}