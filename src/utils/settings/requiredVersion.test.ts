import { expect, test } from 'bun:test'
import {
  checkRequiredVersion,
  compareVersions,
  parseVersion,
  SettingsSchema,
} from './types.js'

test('parseVersion accepts x.y.z, partial versions, prerelease, and v prefix', () => {
  expect(parseVersion('2.1.163')).toEqual({
    major: 2,
    minor: 1,
    patch: 163,
    prerelease: [],
  })
  expect(parseVersion('v2.1')).toEqual({
    major: 2,
    minor: 1,
    patch: 0,
    prerelease: [],
  })
  expect(parseVersion('V2')).toEqual({
    major: 2,
    minor: 0,
    patch: 0,
    prerelease: [],
  })
  expect(parseVersion('1.2.3-beta.1')).toEqual({
    major: 1,
    minor: 2,
    patch: 3,
    prerelease: ['beta', '1'],
  })
  expect(parseVersion('1.2.3+build.5')).toEqual({
    major: 1,
    minor: 2,
    patch: 3,
    prerelease: [],
  })
  expect(parseVersion('')).toBeNull()
  expect(parseVersion('abc')).toBeNull()
  expect(parseVersion('1.2.3.4')).toBeNull()
  expect(parseVersion('1..2')).toBeNull()
  expect(parseVersion('1.2.3-')).toBeNull()
})

test('compareVersions orders core versions and prereleases', () => {
  expect(compareVersions('2.1.163', '2.1.163')).toBe(0)
  expect(compareVersions('2.1.162', '2.1.163')).toBe(-1)
  expect(compareVersions('2.1.164', '2.1.163')).toBe(1)
  expect(compareVersions('2.2.0', '2.1.99')).toBe(1)
  expect(compareVersions('3.0.0', '2.99.99')).toBe(1)
  expect(compareVersions('v2.1.5', '2.1.5')).toBe(0)
  expect(compareVersions('1.0.0-alpha', '1.0.0')).toBe(-1)
  expect(compareVersions('1.0.0', '1.0.0-alpha')).toBe(1)
  expect(compareVersions('1.0.0-alpha.1', '1.0.0-alpha.2')).toBe(-1)
  expect(compareVersions('1.0.0-alpha.2', '1.0.0-alpha.10')).toBe(-1)
  expect(compareVersions('1.0.0-alpha', '1.0.0-alpha.1')).toBe(-1)
  expect(compareVersions('1.0.0-1', '1.0.0-alpha')).toBe(-1)
  expect(compareVersions('not-a-version', '1.0.0')).toBeNull()
})

test('checkRequiredVersion returns error strings only when out of range', () => {
  expect(
    checkRequiredVersion(
      { requiredMinimumVersion: '2.1.163' },
      '2.1.100',
    ),
  ).toContain(
    'Claudium 2.1.100 is older than the required minimum version 2.1.163.',
  )
  expect(
    checkRequiredVersion(
      { requiredMinimumVersion: '2.1.163' },
      '2.1.163',
    ),
  ).toBeNull()
  expect(
    checkRequiredVersion(
      { requiredMinimumVersion: '2.1.163' },
      '2.2.0',
    ),
  ).toBeNull()
  expect(
    checkRequiredVersion(
      { requiredMaximumVersion: '2.1.163' },
      '2.1.164',
    ),
  ).toContain(
    'Claudium 2.1.164 is newer than the required maximum version 2.1.163.',
  )
  expect(
    checkRequiredVersion(
      { requiredMaximumVersion: '2.1.163' },
      '2.1.163',
    ),
  ).toBeNull()
  expect(
    checkRequiredVersion(
      { requiredMaximumVersion: '2.1.163' },
      '2.1.100',
    ),
  ).toBeNull()
  expect(
    checkRequiredVersion(
      {
        requiredMinimumVersion: '2.1.100',
        requiredMaximumVersion: '2.1.200',
      },
      '2.1.150',
    ),
  ).toBeNull()
  // Invalid setting values are ignored.
  expect(
    checkRequiredVersion(
      { requiredMinimumVersion: 'garbage' },
      '2.1.100',
    ),
  ).toBeNull()
  expect(
    checkRequiredVersion(
      { requiredMaximumVersion: 123 },
      '2.1.100',
    ),
  ).toBeNull()
  expect(checkRequiredVersion(null, '2.1.100')).toBeNull()
  expect(checkRequiredVersion(undefined, '2.1.100')).toBeNull()
})

test('SettingsSchema accepts required version fields', () => {
  const parsed = SettingsSchema().parse({
    requiredMinimumVersion: '2.1.100',
    requiredMaximumVersion: '2.1.200',
  })
  expect(parsed.requiredMinimumVersion).toBe('2.1.100')
  expect(parsed.requiredMaximumVersion).toBe('2.1.200')
})
