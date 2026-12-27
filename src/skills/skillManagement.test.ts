import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import fs from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Command } from '../types/command.js'
import { resetSettingsCache } from '../utils/settings/settingsCache.js'
import {
  clearCommandMemoizationCaches,
  getSlashCommandToolSkills,
  getSkillToolCommands,
} from '../commands.js'
import { getDisabledSkillNames } from './disabledSkills.js'
import { clearSkillCaches, getSkillDirCommands } from './loadSkillsDir.js'
import {
  deleteSkill,
  getDeleteBlockReason,
  setSkillDisabled,
} from './skillManagement.js'

const originalConfigDir = process.env.CLAUDE_CONFIG_DIR
let root: string

function writeSkillAt(relPath: string, name: string): string {
  const skillDir = join(root, relPath)
  const filePath = join(skillDir, 'SKILL.md')
  fs.mkdirSync(skillDir, { recursive: true })
  fs.writeFileSync(
    filePath,
    `---\nname: ${name}\ndescription: ${name} description\n---\nBody.\n`,
  )
  return filePath
}

beforeEach(() => {
  root = fs.mkdtempSync(join(tmpdir(), 'claudium-skill-management-'))
  process.env.CLAUDE_CONFIG_DIR = root
  resetSettingsCache()
  clearSkillCaches()
  clearCommandMemoizationCaches()
})

afterEach(() => {
  resetSettingsCache()
  clearSkillCaches()
  clearCommandMemoizationCaches()
  if (originalConfigDir === undefined) {
    delete process.env.CLAUDE_CONFIG_DIR
  } else {
    process.env.CLAUDE_CONFIG_DIR = originalConfigDir
  }
  fs.rmSync(root, { recursive: true, force: true })
})

describe('setSkillDisabled', () => {
  test('persists disabled skills to user settings and filters them out', async () => {
    writeSkillAt('skills/alpha', 'alpha')
    writeSkillAt('skills/beta', 'beta')
    const cwd = root

    const beforeTool = await getSkillToolCommands(cwd)
    expect(beforeTool.map(c => c.name)).toContain('alpha')

    const result = setSkillDisabled('alpha', true)
    expect(result.success).toBe(true)
    expect(getDisabledSkillNames()).toEqual(['alpha'])

    const raw = JSON.parse(
      fs.readFileSync(join(root, 'settings.json'), 'utf8'),
    )
    expect(raw.disabledSkills).toEqual(['alpha'])

    const skillToolCommands = await getSkillToolCommands(cwd)
    expect(skillToolCommands.map(c => c.name)).not.toContain('alpha')
    expect(skillToolCommands.map(c => c.name)).toContain('beta')

    const slashSkills = await getSlashCommandToolSkills(cwd)
    expect(slashSkills.map(c => c.name)).not.toContain('alpha')

    const reenable = setSkillDisabled('alpha', false)
    expect(reenable.success).toBe(true)
    expect(getDisabledSkillNames()).toEqual([])
    const after = await getSkillToolCommands(cwd)
    expect(after.map(c => c.name)).toContain('alpha')
  })

  test('reports already disabled/enabled without rewriting', () => {
    writeSkillAt('skills/alpha', 'alpha')
    const first = setSkillDisabled('alpha', true)
    expect(first.message).toBe('Disabled skill alpha')
    const second = setSkillDisabled('alpha', true)
    expect(second.success).toBe(true)
    expect(second.message).toBe('Skill alpha is already disabled')
    setSkillDisabled('alpha', false)
    const third = setSkillDisabled('alpha', false)
    expect(third.message).toBe('Skill alpha is already enabled')
  })
})

describe('getDeleteBlockReason', () => {
  test('blocks plugin, bundled, mcp and managed skills', () => {
    const base = {
      type: 'prompt' as const,
      name: 'x',
      description: 'd',
      progressMessage: '',
      contentLength: 0,
      filePath: join(root, 'skills', 'x', 'SKILL.md'),
    }
    expect(
      getDeleteBlockReason({
        ...base,
        loadedFrom: 'plugin',
        source: 'plugin',
      } as Command),
    ).toContain('Plugin skills')
    expect(
      getDeleteBlockReason({
        ...base,
        loadedFrom: 'bundled',
        source: 'bundled',
      } as Command),
    ).toContain('Built-in skills')
    expect(
      getDeleteBlockReason({
        ...base,
        loadedFrom: 'skills',
        source: 'policySettings',
      } as Command),
    ).toContain('Managed policy skills')
    expect(
      getDeleteBlockReason({
        ...base,
        loadedFrom: 'skills',
        source: 'userSettings',
        filePath: join(root, 'elsewhere', 'thing.md'),
      } as Command),
    ).toContain('Unexpected skill path')
  })

  test('allows user file-backed skills', () => {
    const filePath = writeSkillAt('skills/alpha', 'alpha')
    expect(
      getDeleteBlockReason({
        type: 'prompt',
        name: 'alpha',
        description: 'd',
        progressMessage: '',
        contentLength: 0,
        loadedFrom: 'skills',
        source: 'userSettings',
        filePath,
      } as Command),
    ).toBeNull()
  })
})

describe('deleteSkill', () => {
  test('deletes a SKILL.md skill directory and removes it from listings', async () => {
    writeSkillAt('skills/alpha', 'alpha')
    const commands = await getSkillDirCommands(root)
    const alpha = commands.find(c => c.name === 'alpha')!
    expect(alpha).toBeDefined()

    const result = await deleteSkill(alpha)
    expect(result).toEqual({ success: true, message: 'Deleted skill alpha' })
    expect(fs.existsSync(join(root, 'skills', 'alpha'))).toBe(false)

    const after = await getSkillToolCommands(root)
    expect(after.map(c => c.name)).not.toContain('alpha')
  })

  test('deletes a legacy single-file command', async () => {
    const commandsDir = join(root, 'commands')
    fs.mkdirSync(commandsDir, { recursive: true })
    const legacyPath = join(commandsDir, 'legacy.md')
    fs.writeFileSync(
      legacyPath,
      '---\ndescription: legacy skill\n---\nBody.\n',
    )
    const commands = await getSkillDirCommands(root)
    const legacy = commands.find(c => c.name === 'legacy')!
    expect(legacy).toBeDefined()

    const result = await deleteSkill(legacy)
    expect(result.success).toBe(true)
    expect(fs.existsSync(legacyPath)).toBe(false)
  })

  test('refuses to delete plugin skills', async () => {
    const result = await deleteSkill({
      type: 'prompt',
      name: 'plug',
      description: 'd',
      progressMessage: '',
      contentLength: 0,
      loadedFrom: 'plugin',
      source: 'plugin',
      filePath: join(root, 'skills', 'plug', 'SKILL.md'),
    } as Command)
    expect(result.success).toBe(false)
    expect(result.message).toContain('Plugin skills')
  })
})
