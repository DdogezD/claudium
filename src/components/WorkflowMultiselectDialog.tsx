import React, { useCallback, useState } from 'react'
type Workflow = 'claude' | 'claude-review'
import { Box, Link, Text } from '../ink.js'
import { SelectMulti } from './CustomSelect/SelectMulti.js'
import { Dialog } from './design-system/Dialog.js'
import type { HintEntry } from './design-system/DialogHints.js'

type WorkflowOption = {
  value: Workflow
  label: string
}

type Props = {
  onSubmit: (selectedWorkflows: Workflow[]) => void
  defaultSelections: Workflow[]
}

const WORKFLOWS: WorkflowOption[] = [
  {
    value: 'claude' as const,
    label: '@Claudium - Tag @claude in issues and PR comments',
  },
  {
    value: 'claude-review' as const,
    label: 'Claudium Review - Automated code review on new PRs',
  },
]

export function WorkflowMultiselectDialog({
  onSubmit,
  defaultSelections,
}: Props): React.ReactNode {
  const [showError, setShowError] = useState(false)

  const handleSubmit = useCallback(
    (selectedValues: Workflow[]) => {
      if (selectedValues.length === 0) {
        setShowError(true)
        return
      }
      setShowError(false)
      onSubmit(selectedValues)
    },
    [onSubmit],
  )

  const handleChange = useCallback(() => {
    setShowError(false)
  }, [])

  // Cancel just shows the error - user must select at least one workflow
  const handleCancel = useCallback(() => {
    setShowError(true)
  }, [])

  const hints: HintEntry[] = [
    { shortcut: '↑↓', action: 'navigate', kind: 'navigate' },
    { shortcut: 'Space', action: 'toggle', kind: 'action' },
    { shortcut: 'Enter', action: 'confirm', kind: 'action' },
    {
      keybinding: {
        action: 'confirm:no',
        context: 'Confirmation',
        fallback: 'Esc',
      },
      action: 'cancel',
      kind: 'close',
      onClick: handleCancel,
    },
  ]

  return (
    <Dialog
      title="Select GitHub workflows to install"
      subtitle="We'll create a workflow file in your repository for each one you select."
      onCancel={handleCancel}
      hints={hints}
    >
      <Box>
        <Text dimColor>
          More workflow examples (issue triage, CI fixes, etc.) at:{' '}
          <Link url="https://github.com/anthropics/claude-code-action/blob/main/examples/">
            https://github.com/anthropics/claude-code-action/blob/main/examples/
          </Link>
        </Text>
      </Box>

      <SelectMulti
        options={WORKFLOWS.map(workflow => ({
          label: workflow.label,
          value: workflow.value,
        }))}
        defaultValue={defaultSelections}
        onSubmit={handleSubmit}
        onChange={handleChange}
        onCancel={handleCancel}
        hideIndexes
      />

      {showError && (
        <Box>
          <Text color="error">
            You must select at least one workflow to continue
          </Text>
        </Box>
      )}
    </Dialog>
  )
}