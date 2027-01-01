import React, { useState } from 'react'
import type {
  ExternalPermissionMode,
  PermissionMode,
} from '../types/permissions.js'

import { Box, Link, Text } from '../ink.js'
import { updateSettingsForSource } from '../utils/settings/settings.js'
import { Select } from './CustomSelect/index.js'
import { Dialog } from './design-system/Dialog.js'
import { cancelHint } from './design-system/DialogHints.js'

// NOTE: This copy is legally reviewed — do not modify without Legal team approval.
export const AUTO_MODE_DESCRIPTION =
  "Auto mode lets Claudium handle permission prompts automatically — Claudium checks each tool call for risky actions and prompt injection before executing. Actions Claudium identifies as safe are executed, while actions Claudium identifies as risky are blocked and Claudium may try a different approach. Ideal for long-running tasks. Sessions are slightly more expensive. Claudium can make mistakes that allow harmful commands to run, it's recommended to only use in isolated environments. Shift+Tab to change mode."

type Props = {
  onAccept(): void
  onDecline(): void
  // Startup gate: decline exits the process, so relabel accordingly.
  declineExits?: boolean
}

export function AutoModeOptInDialog({
  onAccept,
  onDecline,
  declineExits,
}: Props): React.ReactNode {
  const [focusedValue, setFocusedValue] = useState<
    'accept' | 'accept-default' | 'decline'
  >('accept-default')
  React.useEffect(() => {
  }, [])

  function onChange(value: 'accept' | 'accept-default' | 'decline') {
    switch (value) {
      case 'accept': {
        updateSettingsForSource('userSettings', {
          skipAutoPermissionPrompt: true,
        })
        onAccept()
        break
      }
      case 'accept-default': {
        updateSettingsForSource('userSettings', {
          skipAutoPermissionPrompt: true,
          // 'auto' is an internal PermissionMode persisted to settings.json
          // even though the settings schema types defaultMode as the external
          // set; permissionSetup.ts reads it back as a PermissionMode.
          permissions: {
            defaultMode: 'auto' as PermissionMode as ExternalPermissionMode,
          },
        })
        onAccept()
        break
      }
      case 'decline': {
        onDecline()
        break
      }
    }
  }

  return (
    <Dialog
      title="Enable auto mode?"
      color="warning"
      onCancel={onDecline}
      hints={[
        {
          shortcut: 'Enter',
          action: 'confirm',
          kind: 'action',
          onClick: () => onChange(focusedValue),
        },
        cancelHint({ onClick: onDecline }),
      ]}
    >
      <Box flexDirection="column" gap={1}>
        <Text>{AUTO_MODE_DESCRIPTION}</Text>

        <Link url="https://code.claude.com/docs/en/security" />
      </Box>

      <Select
        options={[
          ...(true
            ? [
                {
                  label: 'Yes, and make it my default mode',
                  value: 'accept-default' as const,
                },
              ]
            : []),
          { label: 'Yes, enable auto mode', value: 'accept' as const },
          {
            label: declineExits ? 'No, exit' : 'No, go back',
            value: 'decline' as const,
          },
        ]}
        onChange={value =>
          onChange(value as 'accept' | 'accept-default' | 'decline')
        }
        onCancel={onDecline}
        onFocus={value =>
          setFocusedValue(value as 'accept' | 'accept-default' | 'decline')
        }
      />
    </Dialog>
  )
}