import { expect, test } from 'bun:test'
import {
  DEFAULT_MCP_MAX_RESULT_SIZE_CHARS,
  MAX_MCP_MAX_RESULT_SIZE_CHARS,
  MIN_MCP_MAX_RESULT_SIZE_CHARS,
  resolveMaxResultSizeChars,
} from './client.js'


test('resolveMaxResultSizeChars honours finite positive meta values and clamps them', () => {
  expect(
    resolveMaxResultSizeChars({
      _meta: { 'anthropic/maxResultSizeChars': 200_000 },
    }),
  ).toBe(200_000)
  expect(
    resolveMaxResultSizeChars({
      _meta: { 'anthropic/maxResultSizeChars': 999_999 },
    }),
  ).toBe(MAX_MCP_MAX_RESULT_SIZE_CHARS)
  expect(
    resolveMaxResultSizeChars({
      _meta: { 'anthropic/maxResultSizeChars': 1 },
    }),
  ).toBe(MIN_MCP_MAX_RESULT_SIZE_CHARS)
})

test('resolveMaxResultSizeChars falls back to default for invalid values', () => {
  expect(resolveMaxResultSizeChars({})).toBe(DEFAULT_MCP_MAX_RESULT_SIZE_CHARS)
  expect(resolveMaxResultSizeChars({ _meta: {} })).toBe(
    DEFAULT_MCP_MAX_RESULT_SIZE_CHARS,
  )
  expect(
    resolveMaxResultSizeChars({
      _meta: { 'anthropic/maxResultSizeChars': '200000' },
    }),
  ).toBe(DEFAULT_MCP_MAX_RESULT_SIZE_CHARS)
  expect(
    resolveMaxResultSizeChars({
      _meta: { 'anthropic/maxResultSizeChars': Number.NaN },
    }),
  ).toBe(DEFAULT_MCP_MAX_RESULT_SIZE_CHARS)
  expect(
    resolveMaxResultSizeChars({
      _meta: { 'anthropic/maxResultSizeChars': Infinity },
    }),
  ).toBe(DEFAULT_MCP_MAX_RESULT_SIZE_CHARS)
  expect(
    resolveMaxResultSizeChars({
      _meta: { 'anthropic/maxResultSizeChars': -5 },
    }),
  ).toBe(DEFAULT_MCP_MAX_RESULT_SIZE_CHARS)
  expect(
    resolveMaxResultSizeChars({
      _meta: { 'anthropic/maxResultSizeChars': 0 },
    }),
  ).toBe(DEFAULT_MCP_MAX_RESULT_SIZE_CHARS)
})

