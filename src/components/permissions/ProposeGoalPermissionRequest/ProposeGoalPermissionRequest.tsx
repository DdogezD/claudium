import { PRODUCT_NAME } from '../../../constants/product.js'
import {
  getGoal,
  subscribeGoalChanges,
} from '../../../services/goal/goalState.js'
import { useSyncExternalStore, useState } from 'react'
import { Box, Text } from '../../../ink.js'
import { Select } from '../../CustomSelect/index.js'
import {
  ScreenHints,
  cancelHint,
} from '../../design-system/DialogHints.js'
import { PermissionDialog } from '../PermissionDialog.js'
import type { PermissionRequestProps } from '../PermissionRequest.js'
import { canonicalizeGoalCondition } from '../../../tools/ProposeGoalTool/ProposeGoalTool.js'

type OptionValue = 'approve' | 'decline'

export function ProposeGoalPermissionRequest({
  toolUseConfirm,
  onDone,
  onReject,
  workerBadge,
}: PermissionRequestProps): React.ReactNode {
  const condition = canonicalizeGoalCondition(
    String(toolUseConfirm.input.condition ?? ''),
  )
  const existingGoal = useSyncExternalStore(subscribeGoalChanges, () => getGoal())
  const replacing =
    existingGoal !== undefined && existingGoal.status === 'active'
      ? existingGoal.condition
      : undefined
  const [focusedOption, setFocusedOption] = useState<OptionValue>('approve')

  function handleResponse(value: OptionValue): void {
    if (value === 'approve') {
      onDone()
      toolUseConfirm.onAllow({ ...toolUseConfirm.input, condition }, [])
    } else {
      onDone()
      onReject()
      toolUseConfirm.onReject()
    }
  }

  return (
    <PermissionDialog
      color="suggestion"
      title={`${PRODUCT_NAME} proposes a goal`}
      workerBadge={workerBadge}
    >
      <Box flexDirection="column" marginTop={1} paddingX={1}>
        <Text>{condition}</Text>
        <Box marginTop={1}>
          <Text dimColor>
            {PRODUCT_NAME} continues with the current work while you decide.
          </Text>
        </Box>
        <Box marginTop={1}>
          <Text dimColor>
            Approving sets this as the session goal, like running /goal: after
            each turn a separate check decides whether the condition is met, and{' '}
            {PRODUCT_NAME} keeps working until it is.
          </Text>
        </Box>
        {replacing !== undefined && (
          <Box marginTop={1}>
            <Text dimColor>Approving replaces the current goal: {replacing}</Text>
          </Box>
        )}
        <Box marginTop={1}>
          <Select<OptionValue>
            options={[
              { label: 'Set this goal', value: 'approve' },
              { label: 'Dismiss', value: 'decline' },
            ]}
            onChange={handleResponse}
            onCancel={() => handleResponse('decline')}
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
                onClick: () => handleResponse(focusedOption),
              },
              cancelHint({ onClick: () => handleResponse('decline') }),
            ]}
          />
        </Box>
      </Box>
    </PermissionDialog>
  )
}
