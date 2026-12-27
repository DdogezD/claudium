import { basename, dirname } from 'path'
import { clearCommandMemoizationCaches } from '../commands.js'
import { clearPromptCache } from '../tools/SkillTool/prompt.js'
import type { Command, PromptCommand } from '../types/command.js'
import { resetSentSkillNames } from '../utils/attachments.js'
import { getFsImplementation } from '../utils/fsOperations.js'
import { logError } from '../utils/log.js'
import {
  getInitialSettings,
  updateSettingsForSource,
} from '../utils/settings/settings.js'
import type { AppState } from '../state/AppState.js'
import {
  getDisabledSkillNames,
  isSkillCommand,
} from './disabledSkills.js'
import { clearSkillCaches, notifySkillsLoaded } from './loadSkillsDir.js'

type SetAppState = (updater: (prev: AppState) => AppState) => void

export type SkillMutationResult = {
  success: boolean
  message: string
}

function publishSkillCommandsChange(): void {
  clearCommandMemoizationCaches()
  clearPromptCache()
  resetSentSkillNames()
  notifySkillsLoaded()
}

function syncSettingsToAppState(setAppState?: SetAppState): void {
  // updateSettingsForSource marks its own write so the file watcher skips the
  // echo; refresh the in-memory settings snapshot explicitly.
  setAppState?.(prev => ({
    ...prev,
    settings: getInitialSettings() as AppState['settings'],
  }))
}

export function setSkillDisabled(
  name: string,
  disabled: boolean,
  setAppState?: SetAppState,
): SkillMutationResult {
  const current = getDisabledSkillNames()
  const next = disabled
    ? Array.from(new Set([...current, name]))
    : current.filter(n => n !== name)
  if (
    next.length === current.length &&
    next.every((n, i) => n === current[i])
  ) {
    return {
      success: true,
      message: disabled
        ? `Skill ${name} is already disabled`
        : `Skill ${name} is already enabled`,
    }
  }
  const { error } = updateSettingsForSource('userSettings', {
    disabledSkills: next,
  })
  if (error) {
    return {
      success: false,
      message: `Failed to update disabled skills: ${error.message}`,
    }
  }
  syncSettingsToAppState(setAppState)
  publishSkillCommandsChange()
  return {
    success: true,
    message: disabled ? `Disabled skill ${name}` : `Enabled skill ${name}`,
  }
}

function hasSkillsOrCommandsSegment(filePath: string): boolean {
  const segments = filePath.split(/[\\/]+/)
  return segments.includes('skills') || segments.includes('commands')
}

function isFileBackedSkill(
  command: Command,
): command is Command & PromptCommand & { filePath: string } {
  return (
    isSkillCommand(command) &&
    typeof command.filePath === 'string' &&
    command.filePath.length > 0
  )
}

export function getDeleteBlockReason(command: Command): string | null {
  if (!isFileBackedSkill(command)) {
    return 'This skill has no file on disk to delete'
  }
  if (command.loadedFrom === 'plugin') {
    return 'Plugin skills are managed by their plugin; disable or uninstall the plugin instead'
  }
  if (command.loadedFrom === 'bundled' || command.loadedFrom === 'mcp') {
    return 'Built-in skills cannot be deleted'
  }
  if (command.source === 'policySettings') {
    return 'Managed policy skills cannot be deleted'
  }
  const filePath = command.filePath
  const base = basename(filePath).toLowerCase()
  if (!base.endsWith('.md') || !hasSkillsOrCommandsSegment(filePath)) {
    return `Unexpected skill path: ${filePath}`
  }
  return null
}

export async function deleteSkill(
  command: Command,
  setAppState?: SetAppState,
): Promise<SkillMutationResult> {
  const blocked = getDeleteBlockReason(command)
  if (blocked) {
    return {
      success: false,
      message: `Cannot delete ${command.name}: ${blocked}`,
    }
  }
  const filePath = (command as Command & PromptCommand & { filePath: string })
    .filePath
  const base = basename(filePath).toLowerCase()

  const isSkillDirectory = base === 'skill.md'
  const targetPath = isSkillDirectory ? dirname(filePath) : filePath
  const fs = getFsImplementation()
  try {
    if (isSkillDirectory) {
      await fs.rm(targetPath, { recursive: true, force: true })
    } else {
      await fs.unlink(targetPath)
    }
  } catch (error) {
    logError(error)
    return {
      success: false,
      message: `Failed to delete skill ${command.name}: ${error instanceof Error ? error.message : String(error)}`,
    }
  }

  const disabled = getDisabledSkillNames()
  if (disabled.includes(command.name)) {
    updateSettingsForSource('userSettings', {
      disabledSkills: disabled.filter(n => n !== command.name),
    })
  }
  clearSkillCaches()
  syncSettingsToAppState(setAppState)
  publishSkillCommandsChange()
  return {
    success: true,
    message: `Deleted skill ${command.name}`,
  }
}
