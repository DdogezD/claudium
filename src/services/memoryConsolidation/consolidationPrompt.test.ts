import { describe, expect, test } from 'bun:test'
import { buildConsolidationPrompt } from './consolidationPrompt.js'

describe('buildConsolidationPrompt', () => {
  const prompt = buildConsolidationPrompt('/tmp/mem', '/tmp/transcripts', 'extra note')

  test('includes the four consolidation phases and extra context', () => {
    expect(prompt).toContain('Memory Consolidation')
    expect(prompt).toContain('## Phase 1 — Orient')
    expect(prompt).toContain('## Phase 2 — Gather recent signal')
    expect(prompt).toContain('## Phase 3 — Consolidate')
    expect(prompt).toContain('## Phase 4 — Prune and index')
    expect(prompt).toContain('/tmp/mem')
    expect(prompt).toContain('/tmp/transcripts')
    expect(prompt).toContain('extra note')
  })

  test('includes CLAUDE.md reconciliation guidance', () => {
    expect(prompt).toContain('Reconcile memories against CLAUDE.md')
    expect(prompt).toContain('do NOT edit CLAUDE.md')
  })

  test('omits features this fork does not support', () => {
    expect(prompt).not.toContain('team/')
    expect(prompt).not.toContain('team memory')
    expect(prompt).not.toContain('memory_write')
    expect(prompt).not.toContain('connector')
  })
})
