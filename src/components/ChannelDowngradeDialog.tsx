import React, { useState } from 'react'
import { Text } from '../ink.js'
import { Select } from './CustomSelect/index.js'
import { Dialog } from './design-system/Dialog.js'
import { cancelHint } from './design-system/DialogHints.js'

export type ChannelDowngradeChoice = 'downgrade' | 'stay' | 'cancel'

type Props = {
  currentVersion: string
  onChoice: (choice: ChannelDowngradeChoice) => void
}

/**
 * Dialog shown when switching from latest to stable channel.
 * Allows user to choose whether to downgrade or stay on current version.
 */
export function ChannelDowngradeDialog({
  currentVersion,
  onChoice,
}: Props): React.ReactNode {
  const [focusedValue, setFocusedValue] =
    useState<ChannelDowngradeChoice>('downgrade')

  function handleSelect(value: ChannelDowngradeChoice): void {
    onChoice(value)
  }

  function handleCancel(): void {
    onChoice('cancel')
  }

  return (
    <Dialog
      title="Switch to Stable Channel"
      onCancel={handleCancel}
      color="permission"
      hideBorder
      hints={[
        {
          shortcut: 'Enter',
          action: 'confirm',
          kind: 'action',
          onClick: () => handleSelect(focusedValue),
        },
        cancelHint({ onClick: handleCancel }),
      ]}
    >
      <Text>
        The stable channel may have an older version than what you&apos;re
        currently running ({currentVersion}).
      </Text>
      <Text dimColor>How would you like to handle this?</Text>
      <Select
        options={[
          {
            label: 'Allow possible downgrade to stable version',
            value: 'downgrade' as ChannelDowngradeChoice,
          },
          {
            label: `Stay on current version (${currentVersion}) until stable catches up`,
            value: 'stay' as ChannelDowngradeChoice,
          },
        ]}
        onChange={handleSelect}
        onFocus={value =>
          setFocusedValue(value as ChannelDowngradeChoice)
        }
      />
    </Dialog>
  )
}
