import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import fs from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { getOriginalCwd, setOriginalCwd } from '../bootstrap/state.js'
import { resetSettingsCache } from '../utils/settings/settingsCache.js'
import {
  clearPluginCommandCache,
  clearPluginSkillsCache,
  getPluginCommands,
  getPluginSkills,
} from '../utils/plugins/loadPluginCommands.js'
import {
  activateConditionalSkillsForPaths,
  clearSkillCaches,
  getDynamicSkills,
  getSkillDirCommands,
} from './loadSkillsDir.js'

const originalCwd = getOriginalCwd()
const originalConfigDir = process.env.CLAUDE_CONFIG_DIR
const originalSafeEnv = process.env.CLAUDE_CODE_SAFE_MODE
const originalSimpleEnv = process.env.CLAUDE_CODE_SIMPLE
const originalArgv = [...process.argv]
let root: string
let configDir: string
let project: string

beforeEach(() => {
  root = fs.mkdtempSync(join(tmpdir(), 'claudium-safe-mode-'))
  configDir = join(root, 'config')
  project = join(root, 'project')
  fs.mkdirSync(configDir, { recursive: true })
  fs.mkdirSync(project, { recursive: true })
  process.env.CLAUDE_CONFIG_DIR = configDir
  delete process.env.CLAUDE_CODE_SAFE_MODE
  delete process.env.CLAUDE_CODE_SIMPLE
  process.argv = [originalArgv[0]!, originalArgv[1]!]
  setOriginalCwd(project)
  clearSkillCaches()
  clearPluginCommandCache()
  clearPluginSkillsCache()
  resetSettingsCache()
})

afterEach(() => {
  setOriginalCwd(originalCwd)
  clearSkillCaches()
  clearPluginCommandCache()
  clearPluginSkillsCache()
  resetSettingsCache()
  process.argv = [...originalArgv]
  if (originalConfigDir === undefined) {
    delete process.env.CLAUDE_CONFIG_DIR
  } else {
    process.env.CLAUDE_CONFIG_DIR = originalConfigDir
  }
  if (originalSafeEnv === undefined) {
    delete process.env.CLAUDE_CODE_SAFE_MODE
  } else {
    process.env.CLAUDE_CODE_SAFE_MODE = originalSafeEnv
  }
  if (originalSimpleEnv === undefined) {
    delete process.env.CLAUDE_CODE_SIMPLE
  } else {
    process.env.CLAUDE_CODE_SIMPLE = originalSimpleEnv
  }
  fs.rmSync(root, { recursive: true, force: true })
})

describe('safe mode customization gates', () => {
  test('skill directory and dynamic skill discovery return nothing in safe mode', async () => {
    const skillDir = join(project, '.claude', 'skills', 'fixture')
    fs.mkdirSync(skillDir, { recursive: true })
    fs.writeFileSync(
      join(skillDir, 'SKILL.md'),
      '---\ndescription: Fixture skill\n---\nFixture.\n',
    )
    process.env.CLAUDE_CODE_SAFE_MODE = '1'

    expect(await getSkillDirCommands(project)).toEqual([])
    expect(getDynamicSkills()).toEqual([])
    expect(activateConditionalSkillsForPaths([join(project, 'a.ts')], project)).toEqual([])
  })

  test('plugin commands and plugin skills return nothing in safe mode', async () => {
    process.env.CLAUDE_CODE_SAFE_MODE = '1'

    expect(await getPluginCommands()).toEqual([])
    expect(await getPluginSkills()).toEqual([])
  })

  test('safe mode via argv is detected by skill and plugin gates', async () => {
    process.argv.push('--safe-mode')

    expect(await getSkillDirCommands(project)).toEqual([])
    expect(await getPluginCommands()).toEqual([])
    expect(await getPluginSkills()).toEqual([])
  })
})
