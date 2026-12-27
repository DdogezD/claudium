import * as React from 'react'
import { useState } from 'react'
import { PRODUCT_NAME } from '../constants/product.js'
import { useExitOnCtrlCDWithKeybindings } from 'src/hooks/useExitOnCtrlCDWithKeybindings.js'
import { Box, Text } from '../ink.js'
import { useKeybinding } from '../keybindings/useKeybinding.js'
import { Select } from './CustomSelect/index.js'
import { DialogHints } from './design-system/DialogHints.js'
import { Pane } from './design-system/Pane.js'

export type Props = {
  currentValue: boolean
  onSelect: (enabled: boolean) => void
  onCancel?: () => void
  isMidConversation?: boolean
}

export function ThinkingToggle({
  currentValue,
  onSelect,
  onCancel,
  isMidConversation,
}: Props): React.ReactNode {
  const exitState = useExitOnCtrlCDWithKeybindings()
  const [confirmationPending, setConfirmationPending] = useState<
    boolean | null
  >(null)

  const options = [
    {
      value: 'true',
      label: 'Enabled',
      description: `${PRODUCT_NAME} will think before responding`,
    },
    {
      value: 'false',
      label: 'Disabled',
      description: `${PRODUCT_NAME} will respond without extended thinking`,
    },
  ]

  const handleCancel = () => {
    if (confirmationPending !== null) {
      setConfirmationPending(null)
    } else {
      onCancel?.()
    }
  }

  // Use configurable keybinding for ESC to cancel/go back
  useKeybinding('confirm:no', handleCancel, { context: 'Confirmation' })

  const handleConfirmPending = () => {
    if (confirmationPending !== null) {
      onSelect(confirmationPending)
    }
  }

  // Use configurable keybinding for Enter to confirm in confirmation mode
  useKeybinding('confirm:yes', handleConfirmPending, {
    context: 'Confirmation',
    isActive: confirmationPending !== null,
  })

  function handleSelectChange(value: string): void {
    const selected = value === 'true'
    if (isMidConversation && selected !== currentValue) {
      setConfirmationPending(selected)
    } else {
      onSelect(selected)
    }
  }

  return (
    <Pane color="permission">
      <Box flexDirection="column">
        <Box marginBottom={1} flexDirection="column">
          <Text color="remember" bold>
            Toggle thinking mode
          </Text>
          <Text dimColor>Enable or disable thinking for this session.</Text>
        </Box>

        {confirmationPending !== null ? (
          <Box flexDirection="column" marginBottom={1} gap={1}>
            <Text color="warning">
              Changing thinking mode mid-conversation will increase latency and
              may reduce quality. For best results, set this at the start of a
              session.
            </Text>
            <Text color="warning">Do you want to proceed?</Text>
          </Box>
        ) : (
          <Box flexDirection="column" marginBottom={1}>
            <Select
              defaultValue={currentValue ? 'true' : 'false'}
              defaultFocusValue={currentValue ? 'true' : 'false'}
              options={options}
              onChange={handleSelectChange}
              onCancel={onCancel ?? (() => {})}
              visibleOptionCount={2}
            />
          </Box>
        )}
      </Box>
      <DialogHints
        italic
        exitState={exitState}
        hints={[
          {
            shortcut: 'Enter',
            action: 'confirm',
            kind: 'action',
            onClick:
              confirmationPending !== null ? handleConfirmPending : undefined,
          },
          {
            keybinding: {
              action: 'confirm:no',
              context: 'Confirmation',
              fallback: 'Esc',
            },
            action: confirmationPending !== null ? 'cancel' : 'exit',
            kind: confirmationPending !== null ? 'close' : 'exit',
            onClick: handleCancel,
          },
        ]}
      />
    </Pane>
  )
}