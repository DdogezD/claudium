import { afterEach, beforeEach, expect, test } from 'bun:test'
import { promptFooterRowCount } from './PromptInputFooter.js'

const saved = new Map<string, string | undefined>()

beforeEach(() => {
  for (const key of ['CLAUDE_CODE_NO_FLICKER']) {
    if (!saved.has(key)) saved.set(key, process.env[key])
  }
  process.env.CLAUDE_CODE_NO_FLICKER = '1'
})

afterEach(() => {
  for (const [key, value] of saved) {
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
  saved.clear()
})

const base = {
  columns: 100,
  rows: 30,
  helpOpen: false,
  mode: 'prompt' as const,
  exitMessageShown: false,
  isPasting: false,
  hasStatusLine: false,
  hasTeammatePills: false,
}

test('promptFooterRowCount tracks the actual footer layout', () => {
  expect(promptFooterRowCount(base)).toBe(1)
  // Narrow terminals stack the left and right footer columns.
  expect(promptFooterRowCount({ ...base, columns: 70 })).toBe(2)
  expect(promptFooterRowCount({ ...base, hasStatusLine: true })).toBe(2)
  expect(
    promptFooterRowCount({ ...base, columns: 70, hasStatusLine: true }),
  ).toBe(3)
  // Short terminals hide the status line row.
  expect(
    promptFooterRowCount({ ...base, rows: 20, hasStatusLine: true }),
  ).toBe(1)
  expect(
    promptFooterRowCount({
      ...base,
      columns: 70,
      rows: 20,
      hasStatusLine: true,
    }),
  ).toBe(2)
  // Teammate pills add a second row to the left column.
  expect(promptFooterRowCount({ ...base, hasTeammatePills: true })).toBe(2)
  expect(
    promptFooterRowCount({ ...base, columns: 70, hasTeammatePills: true }),
  ).toBe(3)
  // Exit message / paste state replace the left side with one solid row.
  expect(
    promptFooterRowCount({
      ...base,
      hasStatusLine: true,
      exitMessageShown: true,
    }),
  ).toBe(1)
  expect(
    promptFooterRowCount({ ...base, hasStatusLine: true, isPasting: true }),
  ).toBe(1)
  // The help menu is a 5-6 row block regardless of width.
  const helpRows = promptFooterRowCount({ ...base, helpOpen: true })
  expect(helpRows).toBeGreaterThanOrEqual(5)
  expect(helpRows).toBeLessThanOrEqual(6)
})
