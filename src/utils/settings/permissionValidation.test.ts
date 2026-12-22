import { afterEach, expect, test } from 'bun:test'
import fs from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { validatePermissionRule } from './permissionValidation.js'
import { parseSettingsFile } from './settings.js'
import { resetSettingsCache } from './settingsCache.js'
import { filterInvalidPermissionRules } from './validation.js'

const tempDirs: string[] = []

afterEach(() => {
  resetSettingsCache()
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('Bash(git * main) allow rule warns without becoming invalid', () => {
  const result = validatePermissionRule('Bash(git * main)', 'allow')
  expect(result.valid).toBe(true)
  expect(result.warning).toContain('wildcard before the rest of the command')
  expect(result.warning).toContain('-c and --exec-path')
  expect(result.warning).toContain('Bash(git status *)')
})

test('Bash(PORT=* npm run dev) allow rule warns about the variable value', () => {
  const result = validatePermissionRule('Bash(PORT=* npm run dev)', 'allow')
  expect(result.valid).toBe(true)
  expect(result.warning).toContain('* in a variable\'s value')
  expect(result.warning).toContain('has npm later in the line')
})

test('Bash(git status) allow rule has no warning', () => {
  const result = validatePermissionRule('Bash(git status)', 'allow')
  expect(result.valid).toBe(true)
  expect(result.warning).toBeUndefined()
})

test('Bash wildcard warnings only apply to allow rules', () => {
  for (const behavior of ['deny', 'ask'] as const) {
    expect(
      validatePermissionRule('Bash(git * main)', behavior).warning,
    ).toBeUndefined()
    expect(
      validatePermissionRule('Bash(PORT=* npm run dev)', behavior).warning,
    ).toBeUndefined()
  }
})

test('filterInvalidPermissionRules keeps warned allow rules and emits warnings', () => {
  const data = {
    permissions: {
      allow: [
        'Bash(git * main)',
        'Bash(PORT=* npm run dev)',
        'Bash(git status)',
      ],
    },
  }

  const warnings = filterInvalidPermissionRules(data, 'settings.json')

  expect(data.permissions.allow).toEqual([
    'Bash(git * main)',
    'Bash(PORT=* npm run dev)',
    'Bash(git status)',
  ])
  expect(warnings).toHaveLength(2)
  expect(warnings.every(w => w.severity === 'warning')).toBe(true)
  expect(warnings.map(w => w.path)).toEqual([
    'permissions.allow',
    'permissions.allow',
  ])
  expect(warnings[0]!.message).toContain('wildcard before the rest')
  expect(warnings[1]!.message).toContain('* in a variable\'s value')
})

test('parseSettingsFile surfaces rule warnings while retaining settings', () => {
  const dir = fs.mkdtempSync(join(tmpdir(), 'claudium-rule-warnings-'))
  tempDirs.push(dir)
  const file = join(dir, 'settings.json')
  fs.writeFileSync(
    file,
    JSON.stringify({
      permissions: {
        allow: [
          'Bash(git * main)',
          'Bash(PORT=* npm run dev)',
          'Bash(git status)',
        ],
      },
    }),
  )

  const { settings, errors } = parseSettingsFile(file)

  expect(settings?.permissions?.allow).toEqual([
    'Bash(git * main)',
    'Bash(PORT=* npm run dev)',
    'Bash(git status)',
  ])
  expect(errors).toHaveLength(2)
  expect(errors.every(e => e.severity === 'warning')).toBe(true)
})
