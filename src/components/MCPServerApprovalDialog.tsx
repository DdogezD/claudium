import React, { useState } from 'react'

import {
  getSettings_DEPRECATED,
  updateSettingsForSource,
} from '../utils/settings/settings.js'
import { Select } from './CustomSelect/index.js'
import { Dialog } from './design-system/Dialog.js'
import { cancelHint } from './design-system/DialogHints.js'
import { MCPServerDialogCopy } from './MCPServerDialogCopy.js'

type Props = {
  serverName: string
  onDone(): void
}

export function MCPServerApprovalDialog({
  serverName,
  onDone,
}: Props): React.ReactNode {
  const [focusedValue, setFocusedValue] = useState<'yes' | 'yes_all' | 'no'>(
    'yes_all',
  )

  function onChange(value: 'yes' | 'yes_all' | 'no') {

    switch (value) {
      case 'yes':
      case 'yes_all': {
        // Get current enabled servers from settings
        const currentSettings = getSettings_DEPRECATED() || {}
        const enabledServers = currentSettings.enabledMcpjsonServers || []

        // Add server if not already enabled
        if (!enabledServers.includes(serverName)) {
          updateSettingsForSource('localSettings', {
            enabledMcpjsonServers: [...enabledServers, serverName],
          })
        }

        if (value === 'yes_all') {
          updateSettingsForSource('localSettings', {
            enableAllProjectMcpServers: true,
          })
        }
        onDone()
        break
      }
      case 'no': {
        // Get current disabled servers from settings
        const currentSettings = getSettings_DEPRECATED() || {}
        const disabledServers = currentSettings.disabledMcpjsonServers || []

        // Add server if not already disabled
        if (!disabledServers.includes(serverName)) {
          updateSettingsForSource('localSettings', {
            disabledMcpjsonServers: [...disabledServers, serverName],
          })
        }
        onDone()
        break
      }
    }
  }

  return (
    <Dialog
      title={`New MCP server found in .mcp.json: ${serverName}`}
      color="warning"
      onCancel={() => onChange('no')}
      hints={[
        {
          shortcut: 'Enter',
          action: 'confirm',
          kind: 'action',
          onClick: () => onChange(focusedValue),
        },
        cancelHint({ onClick: () => onChange('no') }),
      ]}
    >
      <MCPServerDialogCopy />

      <Select
        options={[
          {
            label: `Use this and all future MCP servers in this project`,
            value: 'yes_all',
          },
          { label: `Use this MCP server`, value: 'yes' },
          { label: `Continue without using this MCP server`, value: 'no' },
        ]}
        onChange={value => onChange(value as 'yes_all' | 'yes' | 'no')}
        onCancel={() => onChange('no')}
        onFocus={value =>
          setFocusedValue(value as 'yes_all' | 'yes' | 'no')
        }
      />
    </Dialog>
  )
}
