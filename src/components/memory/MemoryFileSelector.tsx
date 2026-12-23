import chalk from 'chalk'
import { mkdir } from 'fs/promises'
import { join } from 'path'
import * as React from 'react'
import { use, useEffect, useState } from 'react'
import { getOriginalCwd } from '../../bootstrap/state.js'
import { useExitOnCtrlCDWithKeybindings } from '../../hooks/useExitOnCtrlCDWithKeybindings.js'
import { Box, Text } from '../../ink.js'
import { useKeybinding } from '../../keybindings/useKeybinding.js'
import { getAutoMemPath, isAutoMemoryEnabled } from '../../memdir/paths.js'
import { isMemoryConsolidationEnabled } from '../../services/memoryConsolidation/config.js'
import { readLastConsolidatedAt } from '../../services/memoryConsolidation/consolidationLock.js'
import { useAppState } from '../../state/AppState.js'
import { getAgentMemoryDir } from '../../tools/AgentTool/agentMemory.js'
import { openPath } from '../../utils/browser.js'
import { getMemoryFiles, type MemoryFileInfo } from '../../utils/claudemd.js'
import { getClaudeConfigHomeDir } from '../../utils/envUtils.js'
import { getDisplayPath } from '../../utils/file.js'
import { formatRelativeTimeAgo } from '../../utils/format.js'
import { projectIsInGitRepo } from '../../utils/memory/versions.js'
import { updateSettingsForSource } from '../../utils/settings/settings.js'
import { Select } from '../CustomSelect/index.js'
import { ListItem } from '../design-system/ListItem.js'

interface ExtendedMemoryFileInfo extends MemoryFileInfo {
  isNested?: boolean
  exists: boolean
}

// Remember last selected path
let lastSelectedPath: string | undefined

const OPEN_FOLDER_PREFIX = '__open_folder__'
const CONSOLIDATE_VALUE = '__consolidate__'

type Props = {
  onSelect: (path: string) => void
  onCancel: () => void
  onConsolidate: () => void
}

export function MemoryFileSelector({
  onSelect,
  onCancel,
  onConsolidate,
}: Props): React.ReactNode {
  const existingMemoryFiles = use(getMemoryFiles())

  // Create entries for User and Project CLAUDE.md even if they don't exist
  const userMemoryPath = join(getClaudeConfigHomeDir(), 'CLAUDE.md')
  const projectMemoryPath = join(getOriginalCwd(), 'CLAUDE.md')

  // Check if these are already in the existing files
  const hasUserMemory = existingMemoryFiles.some(f => f.path === userMemoryPath)
  const hasProjectMemory = existingMemoryFiles.some(
    f => f.path === projectMemoryPath,
  )

  // Filter out the AutoMem entrypoint: it's the MEMORY.md index, and /memory
  // already surfaces "Open auto-memory folder" below. Listing the entrypoint
  // file separately is redundant.
  const allMemoryFiles: ExtendedMemoryFileInfo[] = [
    ...existingMemoryFiles
      .filter(f => f.type !== 'AutoMem')
      .map(f => ({ ...f, exists: true })),
    // Add User memory if it doesn't exist
    ...(hasUserMemory
      ? []
      : [
          {
            path: userMemoryPath,
            type: 'User' as const,
            content: '',
            exists: false,
          },
        ]),
    // Add Project memory if it doesn't exist
    ...(hasProjectMemory
      ? []
      : [
          {
            path: projectMemoryPath,
            type: 'Project' as const,
            content: '',
            exists: false,
          },
        ]),
  ]

  const depths = new Map<string, number>()

  // Create options for the select component
  const memoryOptions = allMemoryFiles.map(file => {
    const displayPath = getDisplayPath(file.path)
    const existsLabel = file.exists ? '' : ' (new)'

    // Calculate depth based on parent
    const depth = file.parent ? (depths.get(file.parent) ?? 0) + 1 : 0
    depths.set(file.path, depth)
    const indent = depth > 0 ? '  '.repeat(depth - 1) : ''

    // Format label based on type
    let label: string
    if (
      file.type === 'User' &&
      !file.isNested &&
      file.path === userMemoryPath
    ) {
      label = `User memory`
    } else if (
      file.type === 'Project' &&
      !file.isNested &&
      file.path === projectMemoryPath
    ) {
      label = `Project memory`
    } else if (depth > 0) {
      // For child nodes (imported files), show indented with L
      label = `${indent}L ${displayPath}${existsLabel}`
    } else {
      // For other memory files, just show the path
      label = `${displayPath}`
    }

    // Create description based on type - keep the original descriptions for built-in types
    let description: string
    const isGit = projectIsInGitRepo(getOriginalCwd())

    if (file.type === 'User' && !file.isNested) {
      description = 'Saved in ~/.claude/CLAUDE.md'
    } else if (
      file.type === 'Project' &&
      !file.isNested &&
      file.path === projectMemoryPath
    ) {
      description = `${isGit ? 'Checked in at' : 'Saved in'} ./CLAUDE.md`
    } else if (file.parent) {
      // For imported files (with @-import)
      description = '@-imported'
    } else if (file.isNested) {
      // For nested files (dynamically loaded)
      description = 'dynamically loaded'
    } else {
      description = ''
    }

    return {
      label,
      value: file.path,
      description,
    }
  })

  // Add "Open folder" options for auto-memory and agent memory directories
  const folderOptions: Array<{
    label: string
    value: string
    description: string
  }> = []

  const agentDefinitions = useAppState(s => s.agentDefinitions)
  if (isAutoMemoryEnabled()) {
    // Always show auto-memory folder option
    folderOptions.push({
      label: 'Open auto-memory folder',
      value: `${OPEN_FOLDER_PREFIX}${getAutoMemPath()}`,
      description: '',
    })

    // Add agent memory folders for agents that have memory configured
    for (const agent of agentDefinitions.activeAgents) {
      if (agent.memory) {
        const agentDir = getAgentMemoryDir(agent.agentType, agent.memory)
        folderOptions.push({
          label: `Open ${chalk.bold(agent.agentType)} agent memory`,
          value: `${OPEN_FOLDER_PREFIX}${agentDir}`,
          description: `${agent.memory} scope`,
        })
      }
    }
  }

  memoryOptions.push(...folderOptions)

  // Consolidation status: prefer live task state (this session fired it),
  // fall back to the cross-process lock mtime.
  const isConsolidating = useAppState(s =>
    Object.values(s.tasks).some(
      t => t.type === 'memory_consolidation' && t.status === 'running',
    ),
  )
  const [lastConsolidatedAt, setLastConsolidatedAt] = useState<number | null>(
    null,
  )
  useEffect(() => {
    void readLastConsolidatedAt().then(setLastConsolidatedAt)
  }, [isConsolidating])

  const consolidationStatus = isConsolidating
    ? 'running'
    : lastConsolidatedAt === null
      ? '' // stat in flight
      : lastConsolidatedAt === 0
        ? 'never'
        : `last ran ${formatRelativeTimeAgo(new Date(lastConsolidatedAt))}`

  // Prepend the manual consolidation action when auto memory is on.
  const hasConsolidationOption = isAutoMemoryEnabled()
  const allOptions = hasConsolidationOption
    ? [
        {
          label: 'Consolidate memories now',
          value: CONSOLIDATE_VALUE,
          description: 'Merge recent sessions into memory files and prune the index',
          disabled: isConsolidating,
        },
        ...memoryOptions,
      ]
    : memoryOptions

  // Initialize with last selected path if it's still in the options, otherwise
  // the first memory file (not the consolidation action).
  const fileOptionValues = memoryOptions.map(opt => opt.value)
  const initialPath =
    lastSelectedPath && fileOptionValues.includes(lastSelectedPath)
      ? lastSelectedPath
      : memoryOptions[0]?.value || ''

  // Toggle state (local copy of settings so the UI updates immediately)
  const [autoMemoryOn, setAutoMemoryOn] = useState(isAutoMemoryEnabled)
  const [consolidationOn, setConsolidationOn] = useState(
    isMemoryConsolidationEnabled,
  )

  // Consolidation toggle is only meaningful when auto-memory is on. Snapshot
  // at mount so the row doesn't vanish mid-navigation if the user toggles
  // auto-memory off.
  const [showConsolidationRow] = useState(isAutoMemoryEnabled)

  // null = Select has focus, 0 = auto-memory, 1 = consolidation (if shown)
  const [focusedToggle, setFocusedToggle] = useState<number | null>(null)
  const toggleFocused = focusedToggle !== null
  const lastToggleIndex = showConsolidationRow ? 1 : 0

  function handleToggleAutoMemory(): void {
    const newValue = !autoMemoryOn
    updateSettingsForSource('userSettings', { autoMemoryEnabled: newValue })
    setAutoMemoryOn(newValue)
  }

  function handleToggleConsolidation(): void {
    const newValue = !consolidationOn
    updateSettingsForSource('userSettings', {
      autoMemoryConsolidationEnabled: newValue,
    })
    setConsolidationOn(newValue)
  }

  useExitOnCtrlCDWithKeybindings()

  useKeybinding('confirm:no', onCancel, { context: 'Confirmation' })

  useKeybinding(
    'confirm:yes',
    () => {
      if (focusedToggle === 0) handleToggleAutoMemory()
      else if (focusedToggle === 1) handleToggleConsolidation()
    },
    { context: 'Confirmation', isActive: toggleFocused },
  )
  useKeybinding(
    'select:next',
    () => {
      setFocusedToggle(prev =>
        prev !== null && prev < lastToggleIndex ? prev + 1 : null,
      )
    },
    { context: 'Select', isActive: toggleFocused },
  )
  useKeybinding(
    'select:previous',
    () => {
      setFocusedToggle(prev => (prev !== null && prev > 0 ? prev - 1 : prev))
    },
    { context: 'Select', isActive: toggleFocused },
  )

  return (
    <Box flexDirection="column" width="100%">
      <Box flexDirection="column" marginBottom={1}>
        <ListItem isFocused={focusedToggle === 0}>
          <Text>Auto-memory: {autoMemoryOn ? 'on' : 'off'}</Text>
        </ListItem>
        {showConsolidationRow && (
          <ListItem isFocused={focusedToggle === 1} styled={false}>
            <Text color={focusedToggle === 1 ? 'suggestion' : undefined}>
              Auto-consolidation: {consolidationOn ? 'on' : 'off'}
              {consolidationStatus && (
                <Text dimColor> · {consolidationStatus}</Text>
              )}
            </Text>
          </ListItem>
        )}
      </Box>

      <Select
        defaultFocusValue={initialPath}
        options={allOptions}
        isDisabled={toggleFocused}
        onChange={value => {
          if (value === CONSOLIDATE_VALUE) {
            onConsolidate()
            return
          }
          if (value.startsWith(OPEN_FOLDER_PREFIX)) {
            const folderPath = value.slice(OPEN_FOLDER_PREFIX.length)
            // Ensure folder exists before opening (idempotent; swallow
            // permission errors to match previous behavior)
            void mkdir(folderPath, { recursive: true })
              .catch(() => {})
              .then(() => openPath(folderPath))
            return
          }
          lastSelectedPath = value // Remember the selection
          onSelect(value)
        }}
        onCancel={onCancel}
        onUpFromFirstItem={() => setFocusedToggle(lastToggleIndex)}
      />
    </Box>
  )
}
