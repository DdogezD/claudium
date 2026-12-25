import { describe, expect, test } from 'bun:test'
import { normalizePastedText } from './utils.js'

describe('normalizePastedText', () => {
  test('collapses CRLF into a single newline', () => {
    expect(normalizePastedText('line-one\r\nline-two\r\nline-three')).toBe(
      'line-one\nline-two\nline-three',
    )
  })

  test('normalizes lone CR to newline', () => {
    expect(normalizePastedText('a\rb')).toBe('a\nb')
  })

  test('strips ANSI escape codes', () => {
    expect(normalizePastedText('\u001b[31mred\u001b[0m')).toBe('red')
  })

  test('expands tabs to four spaces', () => {
    expect(normalizePastedText('a\tb')).toBe('a    b')
  })
})
