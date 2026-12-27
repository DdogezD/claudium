import figures from 'figures'
import * as React from 'react'
import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  type Command,
  type CommandBase,
  type CommandResultDisplay,
  getCommandName,
  type PromptCommand,
} from '../../commands.js'
import { useModalOrTerminalSize } from '../../context/modalContext.js'
import { useTerminalSize } from '../../hooks/useTerminalSize.js'
// eslint-disable-next-line custom-rules/prefer-use-keybindings -- filter input needs raw character input
import { Box, Text, useInput } from '../../ink.js'
import { useKeybinding } from '../../keybindings/useKeybinding.js'
import { getDisabledSkillNames } from '../../skills/disabledSkills.js'
import {
  estimateSkillFrontmatterTokens,
  getSkillsPath,
} from '../../skills/loadSkillsDir.js'
import {
  deleteSkill,
  getDeleteBlockReason,
  setSkillDisabled,
} from '../../skills/skillManagement.js'
import type { AppState } from '../../state/AppState.js'
import { getDisplayPath } from '../../utils/file.js'
import { formatTokens } from '../../utils/format.js'
import {
  getSourceDisplayName,
  type SettingSource,
} from '../../utils/settings/constants.js'
import { plural } from '../../utils/stringUtils.js'
import { Select } from '../CustomSelect/select.js'
import { Dialog } from '../design-system/Dialog.js'
import type { HintEntry } from '../design-system/DialogHints.js'

// Skills are always PromptCommands with CommandBase properties
type SkillCommand = CommandBase & PromptCommand

type SkillSource = SettingSource | 'plugin' | 'mcp' | 'bundled'

const SOURCE_ORDER: SkillSource[] = [
  'projectSettings',
  'userSettings',
  'policySettings',
  'localSettings',
  'flagSettings',
  'plugin',
  'bundled',
  'mcp',
]

type MenuExitOptions = {
  display?: CommandResultDisplay
  shouldQuery?: boolean
  metaMessages?: string[]
  nextInput?: string
  submitNextInput?: boolean
}

type Props = {
  onExit: (result?: string, options?: MenuExitOptions) => void
  commands: Command[]
  setAppState?: (updater: (prev: AppState) => AppState) => void
}

type FilterableSkill = {
  name: string
  description?: string
  argumentHint?: string
  userFacingName?: () => string
}

type Mode =
  | { kind: 'list' }
  | { kind: 'actions'; skillName: string; skillSource: string }
  | { kind: 'confirm-delete'; skillName: string; skillSource: string }

type DisplayRow =
  | { type: 'header'; source: SkillSource; skills: SkillCommand[] }
  | { type: 'skill'; skill: SkillCommand }

/**
 * Filter skills by a case-insensitive substring match against the visible
 * name, description, and argument hint. Preserves input order and returns the
 * original list when the query is empty.
 */
export function filterSkills<T extends FilterableSkill>(
  skills: T[],
  query: string,
): T[] {
  const normalized = query.trim().toLowerCase()
  if (!normalized) return skills
  return skills.filter(skill => {
    const displayName = (skill.userFacingName?.() ?? skill.name).toLowerCase()
    if (displayName.includes(normalized)) return true
    if (skill.name.toLowerCase().includes(normalized)) return true
    if (skill.description?.toLowerCase().includes(normalized)) return true
    if (skill.argumentHint?.toLowerCase().includes(normalized)) return true
    return false
  })
}

function getSourceTitle(source: SkillSource): string {
  if (source === 'plugin') {
    return 'Plugin skills'
  }
  if (source === 'mcp') {
    return 'MCP skills'
  }
  if (source === 'bundled') {
    return 'Bundled skills'
  }
  return `${getSourceDisplayName(source)} skills`
}

function getSourceSubtitle(
  source: SkillSource,
  skills: SkillCommand[],
): string | undefined {
  // MCP skills show server names; file-based skills show filesystem paths.
  // Skill names are `<server>:<skill>`, not `mcp__<server>__…`.
  if (source === 'mcp') {
    const servers = [
      ...new Set(
        skills
          .map(s => {
            const idx = s.name.indexOf(':')
            return idx > 0 ? s.name.slice(0, idx) : null
          })
          .filter((n): n is string => n != null),
      ),
    ]
    return servers.length > 0 ? servers.join(', ') : undefined
  }
  if (source === 'bundled') {
    return 'built-in'
  }
  const skillsPath = getSkillsPath(source, 'skills')
  if (!skillsPath) {
    return undefined
  }
  const displaySkillsPath = getDisplayPath(skillsPath)
  const hasCommandsSkills = skills.some(
    s => s.loadedFrom === 'commands_DEPRECATED',
  )
  return hasCommandsSkills
    ? `${displaySkillsPath}, ${getDisplayPath(getSkillsPath(source, 'commands'))}`
    : displaySkillsPath
}

function buildGroups(
  skills: SkillCommand[],
): Record<SkillSource, SkillCommand[]> {
  const groups: Record<SkillSource, SkillCommand[]> = {
    policySettings: [],
    userSettings: [],
    projectSettings: [],
    localSettings: [],
    flagSettings: [],
    plugin: [],
    bundled: [],
    mcp: [],
  }

  for (const skill of skills) {
    const source = skill.source as SkillSource
    if (source in groups) {
      groups[source].push(skill)
    }
  }

  for (const group of Object.values(groups)) {
    group.sort((a, b) => getCommandName(a).localeCompare(getCommandName(b)))
  }

  return groups
}

export function SkillsMenu({
  onExit,
  commands,
  setAppState,
}: Props): React.ReactNode {
  const [filterQuery, setFilterQuery] = useState('')
  const [selectedIndex, setSelectedIndex] = useState(0)
  const [scrollOffset, setScrollOffset] = useState(0)
  const [mode, setMode] = useState<Mode>({ kind: 'list' })
  const [disabledNames, setDisabledNames] = useState<string[]>(() =>
    getDisabledSkillNames(),
  )
  const [deletedKeys, setDeletedKeys] = useState<Set<string>>(
    () => new Set(),
  )
  const [status, setStatus] = useState<{
    text: string
    isError?: boolean
  } | null>(null)
  const [deleteError, setDeleteError] = useState<string | null>(null)

  const { rows: terminalRows } = useModalOrTerminalSize(useTerminalSize())
  // Reserve rows for the dialog title/subtitle, filter box, scroll hints and
  // key-hint footer so the window never pushes the hints off screen.
  const maxVisibleRows = Math.max(4, terminalRows - 10)

  // Filter commands for skills and cast to SkillCommand
  const skills = useMemo(() => {
    return commands.filter(
      (cmd): cmd is SkillCommand =>
        cmd.type === 'prompt' &&
        (cmd.loadedFrom === 'skills' ||
          cmd.loadedFrom === 'commands_DEPRECATED' ||
          cmd.loadedFrom === 'plugin' ||
          cmd.loadedFrom === 'mcp' ||
          cmd.loadedFrom === 'bundled') &&
        !deletedKeys.has(`${cmd.source}:${cmd.name}`),
    )
  }, [commands, deletedKeys])

  const filteredSkills = useMemo(
    () => filterSkills(skills, filterQuery),
    [skills, filterQuery],
  )

  const groups = useMemo(() => buildGroups(filteredSkills), [filteredSkills])

  const orderedSkills = useMemo(
    () => SOURCE_ORDER.flatMap(source => groups[source]),
    [groups],
  )

  const displayRows = useMemo((): DisplayRow[] => {
    const rows: DisplayRow[] = []
    for (const source of SOURCE_ORDER) {
      const groupSkills = groups[source]
      if (groupSkills.length === 0) continue
      rows.push({ type: 'header', source, skills: groupSkills })
      for (const skill of groupSkills) {
        rows.push({ type: 'skill', skill })
      }
    }
    return rows
  }, [groups])

  const focusedSkill = orderedSkills[selectedIndex]

  const focusedRowIndex = useMemo(() => {
    if (!focusedSkill) return -1
    return displayRows.findIndex(
      row => row.type === 'skill' && row.skill === focusedSkill,
    )
  }, [displayRows, focusedSkill])

  // Keep the selected index in range when the filtered list shrinks.
  useEffect(() => {
    if (orderedSkills.length === 0) {
      if (selectedIndex !== 0) setSelectedIndex(0)
      return
    }
    if (selectedIndex > orderedSkills.length - 1) {
      setSelectedIndex(orderedSkills.length - 1)
    }
  }, [orderedSkills.length, selectedIndex])

  // Keep the focused row visible within the scroll window.
  useEffect(() => {
    setScrollOffset(prev => {
      const maxOffset = Math.max(0, displayRows.length - maxVisibleRows)
      let next = prev
      if (focusedRowIndex >= 0) {
        if (focusedRowIndex < prev) next = focusedRowIndex
        else if (focusedRowIndex >= prev + maxVisibleRows) {
          next = focusedRowIndex - maxVisibleRows + 1
        }
      }
      next = Math.max(0, Math.min(maxOffset, next))
      return next === prev ? prev : next
    })
  }, [focusedRowIndex, displayRows.length, maxVisibleRows])

  const moveSelection = useCallback(
    (delta: number) => {
      setSelectedIndex(prev => {
        if (orderedSkills.length === 0) return 0
        return Math.max(0, Math.min(orderedSkills.length - 1, prev + delta))
      })
    },
    [orderedSkills.length],
  )

  const updateFilter = useCallback((updater: (prev: string) => string) => {
    setFilterQuery(updater)
    setSelectedIndex(0)
    setScrollOffset(0)
  }, [])

  const handleCancel = useCallback(() => {
    onExit('Skills dialog dismissed', { display: 'system' })
  }, [onExit])

  const backToList = useCallback(() => {
    setDeleteError(null)
    setMode({ kind: 'list' })
  }, [])

  const openActions = useCallback(() => {
    const skill = orderedSkills[selectedIndex]
    if (!skill) return
    setStatus(null)
    setDeleteError(null)
    setMode({
      kind: 'actions',
      skillName: skill.name,
      skillSource: skill.source,
    })
  }, [orderedSkills, selectedIndex])

  const handleEscape = useCallback(() => {
    if (mode.kind === 'list') {
      handleCancel()
    }
  }, [mode.kind, handleCancel])

  // Use Settings context so typing 'n' filters instead of triggering
  // confirm:no; Dialog's own binding is disabled while in list mode.
  useKeybinding('confirm:no', handleEscape, {
    context: 'Settings',
    isActive: mode.kind === 'list',
  })

  useInput(
    (input, key, event) => {
      if (key.upArrow) {
        event.stopImmediatePropagation()
        moveSelection(-1)
        return
      }
      if (key.downArrow) {
        event.stopImmediatePropagation()
        moveSelection(1)
        return
      }
      if (key.pageUp) {
        event.stopImmediatePropagation()
        moveSelection(-maxVisibleRows)
        return
      }
      if (key.pageDown) {
        event.stopImmediatePropagation()
        moveSelection(maxVisibleRows)
        return
      }
      if (key.wheelUp) {
        event.stopImmediatePropagation()
        moveSelection(-1)
        return
      }
      if (key.wheelDown) {
        event.stopImmediatePropagation()
        moveSelection(1)
        return
      }
      if (key.return) {
        event.stopImmediatePropagation()
        openActions()
        return
      }
      if (key.ctrl || key.meta || key.tab || key.escape) return
      if (key.backspace || key.delete) {
        updateFilter(prev => prev.slice(0, -1))
        return
      }
      if (!input) return
      // Terminals/paste streams can batch multiple DEL/backspace characters into
      // a single text chunk; apply them in order instead of inserting raw bytes.
      if (input.includes('\x7f') || input.includes('\b')) {
        updateFilter(prev => {
          let next = prev
          for (const char of input) {
            if (char === '\x7f' || char === '\b') {
              next = next.slice(0, -1)
            } else if (char >= ' ') {
              next += char
            }
          }
          return next
        })
        return
      }
      updateFilter(prev => prev + input)
    },
    { isActive: mode.kind === 'list' },
  )

  const modeSkillName = mode.kind === 'list' ? undefined : mode.skillName
  const modeSkillSource = mode.kind === 'list' ? undefined : mode.skillSource
  const actionSkill = modeSkillName
    ? skills.find(
        skill =>
          skill.name === modeSkillName && skill.source === modeSkillSource,
      )
    : undefined

  const backToActions = useCallback(() => {
    setDeleteError(null)
    if (mode.kind === 'confirm-delete') {
      setMode({
        kind: 'actions',
        skillName: mode.skillName,
        skillSource: mode.skillSource,
      })
    } else {
      setMode({ kind: 'list' })
    }
  }, [mode])

  const handleToggle = useCallback(() => {
    if (!actionSkill) return
    const nextDisabled = !disabledNames.includes(actionSkill.name)
    const result = setSkillDisabled(
      actionSkill.name,
      nextDisabled,
      setAppState,
    )
    setStatus({ text: result.message, isError: !result.success })
    if (result.success) {
      setDisabledNames(getDisabledSkillNames())
    }
  }, [actionSkill, disabledNames, setAppState])

  const handleLoad = useCallback(() => {
    if (!actionSkill) return
    onExit(undefined, {
      display: 'skip',
      nextInput: `/${getCommandName(actionSkill)}`,
      submitNextInput: true,
    })
  }, [actionSkill, onExit])

  const confirmDelete = useCallback(
    (skill: SkillCommand) => {
      void deleteSkill(skill, setAppState).then(result => {
        if (result.success) {
          setDeletedKeys(prev => {
            const next = new Set(prev)
            next.add(`${skill.source}:${skill.name}`)
            return next
          })
          setDisabledNames(getDisabledSkillNames())
          setStatus({ text: result.message })
          setMode({ kind: 'list' })
        } else {
          setDeleteError(result.message)
        }
      })
    },
    [setAppState],
  )

  if (mode.kind === 'actions' && actionSkill) {
    const isDisabled = disabledNames.includes(actionSkill.name)
    const deleteBlock = getDeleteBlockReason(actionSkill)
    const assistantOnly = actionSkill.userInvocable === false
    const loadBlockedReason = isDisabled
      ? 'Skill is disabled; enable it to load it'
      : assistantOnly
        ? 'Only the assistant can invoke this skill'
        : undefined
    const actionOptions = [
      {
        label: 'Load now',
        value: 'load',
        disabled: loadBlockedReason !== undefined,
        description: loadBlockedReason,
      },
      {
        label: isDisabled ? 'Enable skill' : 'Disable skill',
        value: 'toggle',
      },
      {
        label: 'Delete skill',
        value: 'delete',
        disabled: deleteBlock !== null,
        description: deleteBlock ?? undefined,
      },
      { label: 'Back', value: 'back' },
    ]

    const handleActionSelect = (value: string): void => {
      switch (value) {
        case 'load':
          handleLoad()
          break
        case 'toggle':
          handleToggle()
          break
        case 'delete':
          setDeleteError(null)
          setMode({
            kind: 'confirm-delete',
            skillName: actionSkill.name,
            skillSource: actionSkill.source,
          })
          break
        case 'back':
          backToList()
          break
      }
    }

    const actionHints: HintEntry[] = [
      { shortcut: '↑/↓', action: 'select', kind: 'navigate' },
      { shortcut: 'Enter', action: 'confirm', kind: 'action' },
      {
        keybinding: {
          action: 'confirm:no',
          context: 'Confirmation',
          fallback: 'Esc',
        },
        action: 'back',
        kind: 'back',
        onClick: backToList,
      },
    ]

    return (
      <Dialog
        title={getCommandName(actionSkill)}
        subtitle={actionSkill.description}
        onCancel={backToList}
        hints={actionHints}
      >
        <Box flexDirection="column">
          <Select
            options={actionOptions}
            onChange={handleActionSelect}
            onCancel={backToList}
            hideIndexes
            visibleOptionCount={6}
          />
          {status && (
            <Box marginTop={1}>
              <Text
                color={status.isError ? 'error' : undefined}
                dimColor={!status.isError}
              >
                {status.text}
              </Text>
            </Box>
          )}
        </Box>
      </Dialog>
    )
  }

  if (mode.kind === 'confirm-delete' && actionSkill) {
    const confirmHints: HintEntry[] = [
      { shortcut: '↑/↓', action: 'select', kind: 'navigate' },
      { shortcut: 'Enter', action: 'confirm', kind: 'action' },
      {
        keybinding: {
          action: 'confirm:no',
          context: 'Confirmation',
          fallback: 'Esc',
        },
        action: 'cancel',
        kind: 'back',
        onClick: backToActions,
      },
    ]

    return (
      <Dialog
        title="Delete skill"
        color="error"
        onCancel={backToActions}
        hints={confirmHints}
      >
        <Text>
          Are you sure you want to delete the skill{' '}
          <Text bold>{actionSkill.name}</Text>?
        </Text>
        {actionSkill.filePath && (
          <Box marginTop={1}>
            <Text dimColor>{getDisplayPath(actionSkill.filePath)}</Text>
          </Box>
        )}
        <Box marginTop={1}>
          <Select
            options={[
              { label: 'Yes, delete', value: 'yes' },
              { label: 'No, cancel', value: 'no' },
            ]}
            onChange={value => {
              if (value === 'yes') {
                confirmDelete(actionSkill)
              } else {
                backToActions()
              }
            }}
            onCancel={backToActions}
            hideIndexes
          />
        </Box>
        {deleteError && (
          <Box marginTop={1}>
            <Text color="error">{deleteError}</Text>
          </Box>
        )}
      </Dialog>
    )
  }

  const listHints: HintEntry[] = [
    { shortcut: '↑/↓', action: 'select', kind: 'navigate' },
    {
      shortcut: 'Enter',
      action: 'actions',
      kind: 'action',
      onClick: openActions,
    },
    {
      keybinding: {
        action: 'confirm:no',
        context: 'Settings',
        fallback: 'Esc',
      },
      action: 'close',
      kind: 'close',
      onClick: handleCancel,
    },
  ]

  if (skills.length === 0) {
    return (
      <Dialog
        title="Skills"
        subtitle="No skills found"
        onCancel={handleCancel}
        isCancelActive={false}
        hints={listHints}
      >
        {status && (
          <Text
            color={status.isError ? 'error' : undefined}
            dimColor={!status.isError}
          >
            {status.text}
          </Text>
        )}
        <Text dimColor>
          Create skills in .claude/skills/ or ~/.claude/skills/
        </Text>
      </Dialog>
    )
  }

  const renderSkillRow = (skill: SkillCommand) => {
    const estimatedTokens = estimateSkillFrontmatterTokens(skill)
    const tokenDisplay = `~${formatTokens(estimatedTokens)}`
    const pluginName =
      skill.source === 'plugin'
        ? skill.pluginInfo?.pluginManifest.name
        : undefined
    const isFocused = skill === focusedSkill
    const isDisabled = disabledNames.includes(skill.name)

    return (
      <Box key={`${skill.source}:${skill.name}`}>
        <Text
          color={isFocused ? 'suggestion' : undefined}
          dimColor={!isFocused && isDisabled}
        >
          {isFocused ? `${figures.pointer} ` : '  '}
          {getCommandName(skill)}
        </Text>
        <Text dimColor>
          {pluginName ? ` · ${pluginName}` : ''} · {tokenDisplay} description
          tokens
        </Text>
        {isDisabled && <Text dimColor> · disabled</Text>}
      </Box>
    )
  }

  const renderRow = (row: DisplayRow) => {
    if (row.type === 'skill') {
      return renderSkillRow(row.skill)
    }
    const title = getSourceTitle(row.source)
    const subtitle = getSourceSubtitle(row.source, row.skills)
    return (
      <Box key={`header-${row.source}`}>
        <Text bold dimColor>
          {title}
        </Text>
        {subtitle && <Text dimColor> ({subtitle})</Text>}
      </Box>
    )
  }

  const visibleRows = displayRows.slice(
    scrollOffset,
    scrollOffset + maxVisibleRows,
  )

  return (
    <Dialog
      title="Skills"
      subtitle={`${filteredSkills.length} ${plural(filteredSkills.length, 'skill')}`}
      onCancel={handleCancel}
      isCancelActive={false}
      hints={listHints}
    >
      <Box flexDirection="column">
        <Box>
          <Text dimColor>Filter: </Text>
          <Text>{filterQuery || 'Type to search skills…'}</Text>
        </Box>
        {status && (
          <Text
            color={status.isError ? 'error' : undefined}
            dimColor={!status.isError}
          >
            {status.text}
          </Text>
        )}
        {orderedSkills.length === 0 ? (
          <Text dimColor>No skills match "{filterQuery}"</Text>
        ) : (
          <>
            {scrollOffset > 0 && (
              <Text dimColor>
                {figures.arrowUp} {scrollOffset} more above
              </Text>
            )}
            {visibleRows.map(row => renderRow(row))}
            {scrollOffset + maxVisibleRows < displayRows.length && (
              <Text dimColor>
                {figures.arrowDown}{' '}
                {displayRows.length - scrollOffset - maxVisibleRows} more below
              </Text>
            )}
          </>
        )}
      </Box>
    </Dialog>
  )
}
