import capitalize from 'lodash-es/capitalize.js'
import * as React from 'react'
import { useMemo, useState } from 'react'
import {
  type Command,
  type CommandBase,
  type CommandResultDisplay,
  getCommandName,
  type PromptCommand,
} from '../../commands.js'
// eslint-disable-next-line custom-rules/prefer-use-keybindings -- filter input needs raw character input
import { Box, Text, useInput } from '../../ink.js'
import { useKeybinding } from '../../keybindings/useKeybinding.js'
import {
  estimateSkillFrontmatterTokens,
  getSkillsPath,
} from '../../skills/loadSkillsDir.js'
import { getDisplayPath } from '../../utils/file.js'
import { formatTokens } from '../../utils/format.js'
import {
  getSettingSourceName,
  type SettingSource,
} from '../../utils/settings/constants.js'
import { plural } from '../../utils/stringUtils.js'
import { Dialog } from '../design-system/Dialog.js'
import { DialogHints } from '../design-system/DialogHints.js'

// Skills are always PromptCommands with CommandBase properties
type SkillCommand = CommandBase & PromptCommand

type SkillSource = SettingSource | 'plugin' | 'mcp'

type Props = {
  onExit: (
    result?: string,
    options?: { display?: CommandResultDisplay },
  ) => void
  commands: Command[]
}

type FilterableSkill = {
  name: string
  description?: string
  argumentHint?: string
  userFacingName?: () => string
}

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
  return `${capitalize(getSettingSourceName(source))} skills`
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
  const skillsPath = getDisplayPath(getSkillsPath(source, 'skills'))
  const hasCommandsSkills = skills.some(
    s => s.loadedFrom === 'commands_DEPRECATED',
  )
  return hasCommandsSkills
    ? `${skillsPath}, ${getDisplayPath(getSkillsPath(source, 'commands'))}`
    : skillsPath
}

export function SkillsMenu({ onExit, commands }: Props): React.ReactNode {
  const [filterQuery, setFilterQuery] = useState('')

  // Filter commands for skills and cast to SkillCommand
  const skills = useMemo(() => {
    return commands.filter(
      (cmd): cmd is SkillCommand =>
        cmd.type === 'prompt' &&
        (cmd.loadedFrom === 'skills' ||
          cmd.loadedFrom === 'commands_DEPRECATED' ||
          cmd.loadedFrom === 'plugin' ||
          cmd.loadedFrom === 'mcp'),
    )
  }, [commands])

  const filteredSkills = useMemo(
    () => filterSkills(skills, filterQuery),
    [skills, filterQuery],
  )

  const skillsBySource = useMemo((): Record<SkillSource, SkillCommand[]> => {
    const groups: Record<SkillSource, SkillCommand[]> = {
      policySettings: [],
      userSettings: [],
      projectSettings: [],
      localSettings: [],
      flagSettings: [],
      plugin: [],
      mcp: [],
    }

    for (const skill of filteredSkills) {
      const source = skill.source as SkillSource
      if (source in groups) {
        groups[source].push(skill)
      }
    }

    for (const group of Object.values(groups)) {
      group.sort((a, b) => getCommandName(a).localeCompare(getCommandName(b)))
    }

    return groups
  }, [filteredSkills])

  const handleCancel = (): void => {
    onExit('Skills dialog dismissed', { display: 'system' })
  }

  // Use Settings context so typing 'n' filters instead of triggering
  // confirm:no; Dialog's own binding is disabled below while the filter input
  // is always active.
  useKeybinding('confirm:no', handleCancel, { context: 'Settings' })

  useInput((input, key) => {
    if (key.ctrl || key.meta || key.tab || key.return || key.escape) return
    if (key.backspace || key.delete) {
      setFilterQuery(prev => prev.slice(0, -1))
      return
    }
    if (!input) return
    // Terminals/paste streams can batch multiple DEL/backspace characters into
    // a single text chunk; apply them in order instead of inserting raw bytes.
    if (input.includes('\x7f') || input.includes('\b')) {
      setFilterQuery(prev => {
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
    setFilterQuery(prev => prev + input)
  })

  if (skills.length === 0) {
    return (
      <Dialog
        title="Skills"
        subtitle="No skills found"
        onCancel={handleCancel}
        hideInputGuide
      >
        <Text dimColor>
          Create skills in .claude/skills/ or ~/.claude/skills/
        </Text>
        <DialogHints
          italic
          hints={[
            {
              keybinding: {
                action: 'confirm:no',
                context: 'Confirmation',
                fallback: 'Esc',
              },
              action: 'close',
              kind: 'close',
              onClick: handleCancel,
            },
          ]}
        />
      </Dialog>
    )
  }

  const renderSkill = (skill: SkillCommand) => {
    const estimatedTokens = estimateSkillFrontmatterTokens(skill)
    const tokenDisplay = `~${formatTokens(estimatedTokens)}`
    const pluginName =
      skill.source === 'plugin'
        ? skill.pluginInfo?.pluginManifest.name
        : undefined

    return (
      <Box key={`${skill.name}-${skill.source}`}>
        <Text>{getCommandName(skill)}</Text>
        <Text dimColor>
          {pluginName ? ` · ${pluginName}` : ''} · {tokenDisplay} description
          tokens
        </Text>
      </Box>
    )
  }

  const renderSkillGroup = (source: SkillSource) => {
    const groupSkills = skillsBySource[source]
    if (groupSkills.length === 0) return null

    const title = getSourceTitle(source)
    const subtitle = getSourceSubtitle(source, groupSkills)

    return (
      <Box flexDirection="column" key={source}>
        <Box>
          <Text bold dimColor>
            {title}
          </Text>
          {subtitle && <Text dimColor> ({subtitle})</Text>}
        </Box>
        {groupSkills.map(skill => renderSkill(skill))}
      </Box>
    )
  }

  return (
    <Dialog
      title="Skills"
      subtitle={`${skills.length} ${plural(skills.length, 'skill')}`}
      onCancel={handleCancel}
      hideInputGuide
      isCancelActive={false}
    >
      <Box>
        <Text dimColor>Filter: </Text>
        <Text>{filterQuery || 'Type to search skills…'}</Text>
      </Box>
      {filterQuery && filteredSkills.length === 0 ? (
        <Text dimColor>No skills match "{filterQuery}"</Text>
      ) : (
        <Box flexDirection="column" gap={1}>
          {renderSkillGroup('projectSettings')}
          {renderSkillGroup('userSettings')}
          {renderSkillGroup('policySettings')}
          {renderSkillGroup('plugin')}
          {renderSkillGroup('mcp')}
        </Box>
      )}
      <DialogHints
        italic
        hints={[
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
        ]}
      />
    </Dialog>
  )
}
