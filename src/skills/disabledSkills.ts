import type { Command, PromptCommand } from '../types/command.js'
import { getInitialSettings } from '../utils/settings/settings.js'

// Command sources that represent skills (as opposed to built-in slash commands).
const SKILL_LOADED_FROM = new Set([
  'skills',
  'commands_DEPRECATED',
  'plugin',
  'mcp',
  'bundled',
])

export function getDisabledSkillNames(): string[] {
  const disabled = getInitialSettings().disabledSkills
  return Array.isArray(disabled) ? disabled : []
}

export function isSkillNameDisabled(name: string): boolean {
  return getDisabledSkillNames().includes(name)
}

export function isSkillCommand(
  command: Command,
): command is Command & PromptCommand {
  return (
    command.type === 'prompt' &&
    command.loadedFrom != null &&
    SKILL_LOADED_FROM.has(command.loadedFrom)
  )
}

export function isSkillDisabled(command: Command): boolean {
  return isSkillCommand(command) && isSkillNameDisabled(command.name)
}
