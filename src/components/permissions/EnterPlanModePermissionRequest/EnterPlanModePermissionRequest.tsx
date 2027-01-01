import React, { useState } from 'react'
import { PRODUCT_NAME } from '../../../constants/product.js'
import { handlePlanModeTransition } from '../../../bootstrap/state.js'
import { Box, Text } from '../../../ink.js'

import { useAppState } from '../../../state/AppState.js'
import { isPlanModeInterviewPhaseEnabled } from '../../../utils/planModeV2.js'
import { Select } from '../../CustomSelect/index.js'
import {
  ScreenHints,
  cancelHint,
} from '../../design-system/DialogHints.js'
import { PermissionDialog } from '../PermissionDialog.js'
import type { PermissionRequestProps } from '../PermissionRequest.js'

export function EnterPlanModePermissionRequest({
  toolUseConfirm,
  onDone,
  onReject,
  workerBadge,
}: PermissionRequestProps): React.ReactNode {
  const toolPermissionContextMode = useAppState(
    s => s.toolPermissionContext.mode,
  )
  const [focusedOption, setFocusedOption] = useState<'yes' | 'no'>('yes')

  function handleResponse(value: 'yes' | 'no'): void {
    if (value === 'yes') {
      handlePlanModeTransition(toolPermissionContextMode, 'plan')
      onDone()
      toolUseConfirm.onAllow({}, [
        { type: 'setMode', mode: 'plan', destination: 'session' },
      ])
    } else {
      onDone()
      onReject()
      toolUseConfirm.onReject()
    }
  }

  return (
    <PermissionDialog
      color="planMode"
      title="Enter plan mode?"
      workerBadge={workerBadge}
    >
      <Box flexDirection="column" marginTop={1} paddingX={1}>
        <Text>
          {PRODUCT_NAME} wants to enter plan mode to explore and design an
          implementation approach.
        </Text>

        <Box marginTop={1} flexDirection="column">
          <Text dimColor>In plan mode, {PRODUCT_NAME} will:</Text>
          <Text dimColor> · Explore the codebase thoroughly</Text>
          <Text dimColor> · Identify existing patterns</Text>
          <Text dimColor> · Design an implementation strategy</Text>
          <Text dimColor> · Present a plan for your approval</Text>
        </Box>

        <Box marginTop={1}>
          <Text dimColor>
            No code changes will be made until you approve the plan.
          </Text>
        </Box>

        <Box marginTop={1}>
          <Select
            options={[
              { label: 'Yes, enter plan mode', value: 'yes' as const },
              { label: 'No, start implementing now', value: 'no' as const },
            ]}
            onChange={handleResponse}
            onCancel={() => handleResponse('no')}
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
              cancelHint({ onClick: () => handleResponse('no') }),
            ]}
          />
        </Box>
      </Box>
    </PermissionDialog>
  )
}