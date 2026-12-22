import { afterEach, beforeEach, describe, expect, test } from 'bun:test'

;(globalThis as any).MACRO ??= {
  VERSION: '0.0.0-test',
  BUILD_TIME: 'test',
  PACKAGE_URL: 'test',
}

const ENV_KEYS = [
  'ENABLE_PROMPT_CACHING_1H',
  'ENABLE_PROMPT_CACHING_1H_BEDROCK',
  'FORCE_PROMPT_CACHING_5M',
  'CLAUDE_CODE_USE_BEDROCK',
  'ANTHROPIC_BEDROCK_BASE_URL',
] as const
const saved = new Map<string, string | undefined>()

beforeEach(() => {
  for (const key of ENV_KEYS) {
    saved.set(key, process.env[key])
    delete process.env[key]
  }
})

afterEach(() => {
  for (const key of ENV_KEYS) {
    const value = saved.get(key)
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
  saved.clear()
})

describe('prompt caching env switches', () => {
  test('ENABLE_PROMPT_CACHING_1H enables 1h TTL for every query source', async () => {
    const { getCacheControl, should1hCacheTTL } = await import(
      './claude.js'
    )
    expect(should1hCacheTTL('repl_main_thread')).toBe(false)

    process.env.ENABLE_PROMPT_CACHING_1H = '1'
    expect(should1hCacheTTL('repl_main_thread')).toBe(true)
    expect(should1hCacheTTL()).toBe(true)
    expect(getCacheControl({ querySource: 'repl_main_thread' })).toEqual({
      type: 'ephemeral',
      ttl: '1h',
    })
  })

  test('legacy ENABLE_PROMPT_CACHING_1H_BEDROCK only applies on Bedrock', async () => {
    const { should1hCacheTTL } = await import('./claude.js')
    process.env.ENABLE_PROMPT_CACHING_1H_BEDROCK = 'true'
    expect(should1hCacheTTL('repl_main_thread')).toBe(false)

    process.env.CLAUDE_CODE_USE_BEDROCK = '1'
    expect(should1hCacheTTL('repl_main_thread')).toBe(true)

    delete process.env.CLAUDE_CODE_USE_BEDROCK
    process.env.ANTHROPIC_BEDROCK_BASE_URL = 'https://bedrock.example.com'
    expect(should1hCacheTTL('repl_main_thread')).toBe(true)
  })

  test('FORCE_PROMPT_CACHING_5M overrides 1h env and returns no ttl', async () => {
    const { getCacheControl, should1hCacheTTL } = await import(
      './claude.js'
    )
    process.env.ENABLE_PROMPT_CACHING_1H = '1'
    process.env.FORCE_PROMPT_CACHING_5M = '1'
    expect(should1hCacheTTL('repl_main_thread')).toBe(false)
    expect(getCacheControl({ querySource: 'repl_main_thread' })).toEqual({
      type: 'ephemeral',
    })
  })

  test('defaults to 5m (no ttl) when no env is set', async () => {
    const { getCacheControl, should1hCacheTTL } = await import(
      './claude.js'
    )
    expect(should1hCacheTTL('repl_main_thread')).toBe(false)
    expect(getCacheControl({ querySource: 'repl_main_thread' })).toEqual({
      type: 'ephemeral',
    })
  })
})
