import * as React from 'react'
import { Box, Text } from 'src/ink.js'
import {
  type NetworkHostPattern,
  shouldAllowManagedSandboxDomainsOnly,
} from 'src/utils/sandbox/sandbox-adapter.js'
import { Select } from '../CustomSelect/select.js'
import {
  ScreenHints,
  cancelHint,
} from '../design-system/DialogHints.js'
import { PermissionDialog } from './PermissionDialog.js'

export type SandboxPermissionRequestProps = {
  hostPattern: NetworkHostPattern
  onUserResponse: (response: {
    allow: boolean
    persistToSettings: boolean
  }) => void
}

export function SandboxPermissionRequest({
  hostPattern: { host },
  onUserResponse,
}: SandboxPermissionRequestProps): React.ReactNode {
  function onSelect(value: string) {
    switch (value) {
      case 'yes':
        onUserResponse({ allow: true, persistToSettings: false })
        break
      case 'yes-dont-ask-again':
        onUserResponse({ allow: true, persistToSettings: true })
        break
      case 'no':
        onUserResponse({ allow: false, persistToSettings: false })
        break
    }
  }

  function handleCancel(): void {
    onUserResponse({ allow: false, persistToSettings: false })
  }

  const [focusedOption, setFocusedOption] = React.useState('yes')
  const managedDomainsOnly = shouldAllowManagedSandboxDomainsOnly()

  const options = [
    { label: 'Yes', value: 'yes' },
    ...(!managedDomainsOnly
      ? [
          {
            label: (
              <Text>
                Yes, and don&apos;t ask again for <Text bold>{host}</Text>
              </Text>
            ),
            value: 'yes-dont-ask-again',
          },
        ]
      : []),
    {
      label: 'No, and tell Claudium what to do differently',
      value: 'no',
    },
  ]

  return (
    <PermissionDialog title="Network request outside of sandbox">
      <Box flexDirection="column" paddingX={2} paddingY={1}>
        <Box>
          <Text dimColor>Host:</Text>
          <Text> {host}</Text>
        </Box>
        <Box marginTop={1}>
          <Text>Do you want to allow this connection?</Text>
        </Box>
        <Box>
          <Select
            options={options}
            onChange={onSelect}
            onCancel={handleCancel}
            onFocus={value => setFocusedOption(value)}
          />
        </Box>
        <Box marginTop={1}>
          <ScreenHints
            hints={[
              {
                shortcut: 'Enter',
                action: 'confirm',
                kind: 'action',
                onClick: () => onSelect(focusedOption),
              },
              cancelHint({ onClick: handleCancel }),
            ]}
          />
        </Box>
      </Box>
    </PermissionDialog>
  )
}
