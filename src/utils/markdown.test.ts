import { describe, expect, test } from 'bun:test'
import { marked } from 'marked'
import { applyMarkdown, configureMarked } from './markdown.js'

describe('configureMarked lheading fast path', () => {
  test('plain long text lexes fast (lheading pre-check)', () => {
    configureMarked()
    const text = Array.from(
      { length: 320 },
      (_, i) => `line ${i} ${'x'.repeat(120)}`,
    ).join('\n')
    const start = performance.now()
    const tokens = marked.lexer(text)
    const elapsed = performance.now() - start
    expect(tokens.length).toBe(1)
    expect(tokens[0]!.type).toBe('paragraph')
    // marked's lheading regex backtracks quadratically without the pre-check
    // (~180ms for 41KB); the fast path stays under a few ms.
    expect(elapsed).toBeLessThan(50)
  })

  test('setext headings are still parsed', () => {
    configureMarked()
    const cases: Array<[string, string]> = [
      ['Title\n---\nbody', 'heading'],
      ['a\nb\n===\n', 'heading'],
      ['para\n\n- item\n\nTitle\n=====', 'heading'],
    ]
    for (const [sample, expectedType] of cases) {
      const tokens = marked.lexer(sample)
      expect(tokens.some(t => t.type === expectedType)).toBe(true)
    }
    expect(applyMarkdown('Title\n---\nbody', 'dark', null)).toContain('Title')
    expect(applyMarkdown('plain line\nanother', 'dark', null)).toContain(
      'plain line',
    )
  })
})
