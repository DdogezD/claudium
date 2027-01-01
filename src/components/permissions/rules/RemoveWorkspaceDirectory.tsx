import * as React from 'react'
import { useCallback, useState } from 'react'
import { Select } from '../../../components/CustomSelect/select.js'
import { Box, Text } from '../../../ink.js'
import type { ToolPermissionContext } from '../../../Tool.js'
import { applyPermissionUpdate } from '../../../utils/permissions/PermissionUpdate.js'
import { Dialog } from '../../design-system/Dialog.js'
import { cancelHint } from '../../design-system/DialogHints.js'

type Props = {
  directoryPath: string
  onRemove: () => void
  onCancel: () => void
  permissionContext: ToolPermissionContext
  setPermissionContext: (context: ToolPermissionContext) => void
}

export function RemoveWorkspaceDirectory({
  directoryPath,
  onRemove,
  onCancel,
  permissionContext,
  setPermissionContext,
}: Props): React.ReactNode {
  const [focusedValue, setFocusedValue] = useState('yes')

  const handleRemove = useCallback(() => {
    const updatedContext = applyPermissionUpdate(permissionContext, {
      type: 'removeDirectories',
      directories: [directoryPath],
      destination: 'session',
    })

    setPermissionContext(updatedContext)
    onRemove()
  }, [directoryPath, permissionContext, setPermissionContext, onRemove])

  const handleSelect = useCallback(
    (value: string) => {
      if (value === 'yes') {
        handleRemove()
      } else {
        onCancel()
      }
    },
    [handleRemove, onCancel],
  )

  return (
    <Dialog
      title="Remove directory from workspace?"
      onCancel={onCancel}
      color="error"
      hints={[
        {
          shortcut: 'Enter',
          action: 'confirm',
          kind: 'action',
          onClick: () => handleSelect(focusedValue),
        },
        cancelHint({ onClick: onCancel }),
      ]}
    >
      <Box marginX={2} flexDirection="column">
        <Text bold>{directoryPath}</Text>
      </Box>
      <Text>
        Claudium will no longer have access to files in this directory.
      </Text>
      <Select
        onChange={handleSelect}
        onCancel={onCancel}
        onFocus={value => setFocusedValue(value)}
        options={[
          { label: 'Yes', value: 'yes' },
          { label: 'No', value: 'no' },
        ]}
      />
    </Dialog>
  )
}