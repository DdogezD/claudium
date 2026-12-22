import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import fs from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { getAllowedSettingSources, setAllowedSettingSources } from '../bootstrap/state.js'
import { resetSettingsCache } from '../utils/settings/settingsCache.js'
import {
  clearBundledSkills,
  getBundledSkills,
  registerBundledSkill,
} from './bundledSkills.js'

const originalEnv = process.env.CLAUDE_CODE_DISABLE_BUNDLED_SKILLS
const originalSafeEnv = process.env.CLAUDE_CODE_SAFE_MODE
const originalSimpleEnv = process.env.CLAUDE_CODE_SIMPLE
const originalArgv = [...process.argv]
const originalConfigDir = process.env.CLAUDE_CONFIG_DIR
const originalSources = getAllowedSettingSources()
let root: string

function writeSettings(settings: Record<string, unknown>): void {
  fs.writeFileSync(join(root, 'settings.json'), JSON.stringify(settings))
  resetSettingsCache()
}

function registerFixture(): void {
  registerBundledSkill({
    name: 'batch81-fixture',
    description: 'Batch 81 test fixture',
    async getPromptForCommand() {
      return [{ type: 'text', text: 'fixture' }]
    },
  })
}

beforeEach(() => {
  root = fs.mkdtempSync(join(tmpdir(), 'claudium-bundled-skills-'))
  process.env.CLAUDE_CONFIG_DIR = root
  delete process.env.CLAUDE_CODE_DISABLE_BUNDLED_SKILLS
  delete process.env.CLAUDE_CODE_SAFE_MODE
  delete process.env.CLAUDE_CODE_SIMPLE
  process.argv = [originalArgv[0]!, originalArgv[1]!]
  setAllowedSettingSources(originalSources)
  resetSettingsCache()
  clearBundledSkills()
})

afterEach(() => {
  clearBundledSkills()
  resetSettingsCache()
  setAllowedSettingSources(originalSources)
  process.argv = [...originalArgv]
  if (originalEnv === undefined) {
    delete process.env.CLAUDE_CODE_DISABLE_BUNDLED_SKILLS
  } else {
    process.env.CLAUDE_CODE_DISABLE_BUNDLED_SKILLS = originalEnv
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
  if (originalConfigDir === undefined) {
    delete process.env.CLAUDE_CONFIG_DIR
  } else {
    process.env.CLAUDE_CONFIG_DIR = originalConfigDir
  }
  fs.rmSync(root, { recursive: true, force: true })
})

describe('bundled skills gates', () => {
  test('returns registered skills by default', () => {
    registerFixture()
    expect(getBundledSkills().map(skill => skill.name)).toContain('batch81-fixture')
  })

  test('CLAUDE_CODE_DISABLE_BUNDLED_SKILLS hides skills while keeping the registry', () => {
    registerFixture()
    process.env.CLAUDE_CODE_DISABLE_BUNDLED_SKILLS = '1'
    expect(getBundledSkills()).toEqual([])

    delete process.env.CLAUDE_CODE_DISABLE_BUNDLED_SKILLS
    expect(getBundledSkills().map(skill => skill.name)).toContain('batch81-fixture')
  })

  test('disableBundledSkills setting hides skills while keeping the registry', () => {
    registerFixture()
    writeSettings({ disableBundledSkills: true })
    expect(getBundledSkills()).toEqual([])

    writeSettings({ disableBundledSkills: false })
    expect(getBundledSkills().map(skill => skill.name)).toContain('batch81-fixture')
  })

  test('safe mode hides skills via env or argv while keeping the registry', () => {
    registerFixture()

    process.env.CLAUDE_CODE_SAFE_MODE = '1'
    expect(getBundledSkills()).toEqual([])
    delete process.env.CLAUDE_CODE_SAFE_MODE

    process.argv.push('--safe-mode')
    expect(getBundledSkills()).toEqual([])
    process.argv = [originalArgv[0]!, originalArgv[1]!]

    expect(getBundledSkills().map(skill => skill.name)).toContain('batch81-fixture')
  })
})
