import React, { useCallback, useState } from 'react'

import { Box, Link, Newline, Text } from '../ink.js'
import { gracefulShutdownSync } from '../utils/gracefulShutdown.js'
import { updateSettingsForSource } from '../utils/settings/settings.js'
import { Select } from './CustomSelect/index.js'
import { Dialog } from './design-system/Dialog.js'
import { exitHint } from './design-system/DialogHints.js'

type Props = {
  onAccept(): void
}

export function BypassPermissionsModeDialog({
  onAccept,
}: Props): React.ReactNode {
  const [focusedValue, setFocusedValue] = useState<'accept' | 'decline'>(
    'decline',
  )
  React.useEffect(() => {
  }, [])

  function onChange(value: 'accept' | 'decline') {
    switch (value) {
      case 'accept': {

        updateSettingsForSource('userSettings', {
          skipDangerousModePermissionPrompt: true,
        })
        onAccept()
        break
      }
      case 'decline': {
        gracefulShutdownSync(1)
        break
      }
    }
  }

  const handleEscape = useCallback(() => {
    gracefulShutdownSync(0)
  }, [])

  return (
    <Dialog
      title="WARNING: Claudium running in Bypass Permissions mode"
      color="error"
      onCancel={handleEscape}
      hints={[
        {
          shortcut: 'Enter',
          action: 'confirm',
          kind: 'action',
          onClick: () => onChange(focusedValue),
        },
        exitHint({ onClick: handleEscape }),
      ]}
    >
      <Box flexDirection="column" gap={1}>
        <Text>
          In Bypass Permissions mode, Claudium will not ask for your approval
          before running potentially dangerous commands.
          <Newline />
          This mode should only be used in a sandboxed container/VM that has
          restricted internet access and can easily be restored if damaged.
        </Text>
        <Text>
          By proceeding, you accept all responsibility for actions taken while
          running in Bypass Permissions mode.
        </Text>

        <Link url="https://code.claude.com/docs/en/security" />
      </Box>

      <Select
        options={[
          { label: 'No, exit', value: 'decline' },
          { label: 'Yes, I accept', value: 'accept' },
        ]}
        onChange={value => onChange(value as 'accept' | 'decline')}
        onFocus={value =>
          setFocusedValue(value as 'accept' | 'decline')
        }
      />
    </Dialog>
  )
}