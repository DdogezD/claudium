import { afterEach, beforeEach, expect, test } from 'bun:test'
import fs from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import {
  _getConfigForTesting,
  findBackupCandidates,
  maybeRestoreConfigFromBackup,
  restoreConfigFromBackup,
} from './config.js'
import { getGlobalClaudeFile } from './env.js'

const originalConfigDir = process.env.CLAUDE_CONFIG_DIR
const originalRestoreEnv = process.env.CLAUDE_CODE_RESTORE_CONFIG_FROM_BACKUP
const originalNodeEnv = process.env.NODE_ENV
let root: string
let configDir: string
let backupDir: string
let configFile: string

function clearConfigPathCaches(): void {
  ;(getGlobalClaudeFile as unknown as { cache?: { clear(): void } }).cache?.clear?.()
}

function writeFile(path: string, content: string): void {
  fs.mkdirSync(join(path, '..'), { recursive: true })
  fs.writeFileSync(path, content)
}

beforeEach(() => {
  root = fs.mkdtempSync(join(tmpdir(), 'claudium-config-restore-test-'))
  configDir = join(root, 'config')
  backupDir = join(configDir, 'backups')
  fs.mkdirSync(backupDir, { recursive: true })
  process.env.CLAUDE_CONFIG_DIR = configDir
  delete process.env.CLAUDE_CODE_RESTORE_CONFIG_FROM_BACKUP
  clearConfigPathCaches()
  configFile = getGlobalClaudeFile()
})

afterEach(() => {
  if (originalConfigDir === undefined) delete process.env.CLAUDE_CONFIG_DIR
  else process.env.CLAUDE_CONFIG_DIR = originalConfigDir
  if (originalRestoreEnv === undefined) {
    delete process.env.CLAUDE_CODE_RESTORE_CONFIG_FROM_BACKUP
  } else {
    process.env.CLAUDE_CODE_RESTORE_CONFIG_FROM_BACKUP = originalRestoreEnv
  }
  if (originalNodeEnv === undefined) delete process.env.NODE_ENV
  else process.env.NODE_ENV = originalNodeEnv
  clearConfigPathCaches()
  fs.rmSync(root, { recursive: true, force: true })
})

test('findBackupCandidates lists backups newest first and skips unrelated files', () => {
  writeFile(join(backupDir, '.claude.json.backup.1000'), '{"old":true}')
  writeFile(join(backupDir, '.claude.json.backup.2000'), '{"new":true}')
  writeFile(join(backupDir, '.claude.json.corrupted.3000'), 'broken')
  writeFile(join(dirname(configFile), '.claude.json.backup.1500'), '{"legacy":true}')
  writeFile(`${configFile}.backup`, '{"plain":true}')

  const candidates = findBackupCandidates(configFile, backupDir)
  expect(candidates).toEqual([
    join(backupDir, '.claude.json.backup.2000'),
    join(backupDir, '.claude.json.backup.1000'),
    join(dirname(configFile), '.claude.json.backup.1500'),
    `${configFile}.backup`,
  ])
})

test('restoreConfigFromBackup skips corrupt newest backups and restores the next valid one', () => {
  const corruptConfig = '{"theme": '
  const corruptBackup = '{"theme": "broken'
  const validBackup = '{"theme": "light", "numStartups": 3}'
  writeFile(configFile, corruptConfig)
  const originalMode = fs.statSync(configFile).mode & 0o777
  const newestCorrupt = join(backupDir, '.claude.json.backup.2000')
  const olderValid = join(backupDir, '.claude.json.backup.1000')
  writeFile(newestCorrupt, corruptBackup)
  writeFile(olderValid, validBackup)

  const restored = restoreConfigFromBackup(configFile, backupDir)
  expect(restored).toEqual({
    parsed: { theme: 'light', numStartups: 3 },
    backupPath: olderValid,
  })
  expect(fs.readFileSync(configFile, 'utf8')).toBe(validBackup)
  if (process.platform !== 'win32') {
    expect(fs.statSync(configFile).mode & 0o777).toBe(originalMode)
  }
})

test('restoreConfigFromBackup returns null and leaves config untouched when no backup is valid', () => {
  const corruptConfig = 'not json'
  writeFile(configFile, corruptConfig)
  writeFile(join(backupDir, '.claude.json.backup.1000'), '{broken')
  writeFile(join(backupDir, '.claude.json.backup.2000'), '[1, 2, 3]')

  expect(restoreConfigFromBackup(configFile, backupDir)).toBeNull()
  expect(fs.readFileSync(configFile, 'utf8')).toBe(corruptConfig)
})

test('maybeRestoreConfigFromBackup requires the env var and the global config file', () => {
  const corruptConfig = '{"theme": '
  const validBackup = '{"theme": "light"}'
  writeFile(configFile, corruptConfig)
  writeFile(join(backupDir, '.claude.json.backup.1000'), validBackup)

  // Env not set: no restore.
  expect(maybeRestoreConfigFromBackup(configFile)).toBeNull()
  expect(fs.readFileSync(configFile, 'utf8')).toBe(corruptConfig)

  // Env set but non-global file: never restore.
  process.env.CLAUDE_CODE_RESTORE_CONFIG_FROM_BACKUP = '1'
  const otherFile = join(root, 'other.json')
  writeFile(otherFile, corruptConfig)
  expect(maybeRestoreConfigFromBackup(otherFile, backupDir)).toBeNull()
  expect(fs.readFileSync(otherFile, 'utf8')).toBe(corruptConfig)

  // Env set and global file: restore from the newest valid backup.
  const restored = maybeRestoreConfigFromBackup(configFile)
  expect(restored).toEqual({
    parsed: { theme: 'light' },
    backupPath: join(backupDir, '.claude.json.backup.1000'),
  })
  expect(fs.readFileSync(configFile, 'utf8')).toBe(validBackup)
})

test('getConfig restores a corrupt global config only when the env var is set', () => {
  process.env.NODE_ENV = 'test'
  const corruptConfig = '{"theme": '
  const validBackup = '{"theme": "light", "numStartups": 7}'
  writeFile(configFile, corruptConfig)
  writeFile(join(backupDir, '.claude.json.backup.1000'), validBackup)

  // Without the env var the existing ConfigParseError behavior is preserved.
  expect(() =>
    _getConfigForTesting(configFile, () => ({ default: true }), true),
  ).toThrow()
  expect(fs.readFileSync(configFile, 'utf8')).toBe(corruptConfig)

  process.env.CLAUDE_CODE_RESTORE_CONFIG_FROM_BACKUP = 'true'
  const config = _getConfigForTesting(
    configFile,
    () => ({ default: true }) as Record<string, unknown>,
  )
  expect(config).toEqual({
    default: true,
    theme: 'light',
    numStartups: 7,
  })
  expect(fs.readFileSync(configFile, 'utf8')).toBe(validBackup)
})

test('getConfig keeps the original error path when the only backups are corrupt', () => {
  process.env.NODE_ENV = 'test'
  process.env.CLAUDE_CODE_RESTORE_CONFIG_FROM_BACKUP = '1'
  const corruptConfig = 'not json'
  writeFile(configFile, corruptConfig)
  writeFile(join(backupDir, '.claude.json.backup.1000'), 'still broken')

  expect(() =>
    _getConfigForTesting(configFile, () => ({ default: true }), true),
  ).toThrow()
  expect(fs.readFileSync(configFile, 'utf8')).toBe(corruptConfig)
})
