import { expect, test } from 'bun:test'
import {
  computeContextLegendRowCount,
  CONTEXT_GRID_COLUMNS,
} from './analyzeContext.js'

test('legend row count matches the grid height for a typical 1M session', () => {
  const categories = [
    { name: 'System prompt', tokens: 2300 },
    { name: 'System tools', tokens: 6200 },
    { name: 'MCP tools', tokens: 152 },
    { name: 'Memory files', tokens: 120 },
    { name: 'Skills', tokens: 430 },
    { name: 'Messages', tokens: 8400 },
    { name: 'Free space', tokens: 949398 },
    { name: 'Autocompact buffer', tokens: 33000 },
  ]
  // model line + blank + subtitle + 6 visible categories + Free space + Autocompact
  expect(computeContextLegendRowCount(categories)).toBe(11)
  expect(CONTEXT_GRID_COLUMNS).toBe(10)
})

test('zero-token and deferred categories do not add legend rows', () => {
  expect(
    computeContextLegendRowCount([
      { name: 'System prompt', tokens: 100 },
      { name: 'Free space', tokens: 0 },
      { name: 'Autocompact buffer', tokens: 0 },
    ]),
  ).toBe(3 + 1)
  expect(
    computeContextLegendRowCount([
      { name: 'MCP tools', tokens: 5000, isDeferred: true },
      { name: 'System prompt', tokens: 100 },
      { name: 'Free space', tokens: 1000 },
    ]),
  ).toBe(3 + 1 + 1)
})
