import { describe, expect, test } from 'bun:test'
import { parseBooleanFrontmatter } from './frontmatterParser.js'

describe('parseBooleanFrontmatter', () => {
  test('accepts true aliases case-insensitively and trimmed', () => {
    for (const value of [
      true,
      1,
      'true',
      'TRUE',
      ' True ',
      'yes',
      'YES',
      ' yes ',
      'on',
      'On',
      '1',
      ' 1 ',
    ]) {
      expect(parseBooleanFrontmatter(value)).toBe(true)
    }
  })

  test('rejects false aliases and unknown values', () => {
    for (const value of [
      false,
      0,
      'false',
      'FALSE',
      'no',
      'No',
      'off',
      'OFF',
      '0',
      '',
      '  ',
      'maybe',
      null,
      undefined,
    ]) {
      expect(parseBooleanFrontmatter(value)).toBe(false)
    }
  })
})
