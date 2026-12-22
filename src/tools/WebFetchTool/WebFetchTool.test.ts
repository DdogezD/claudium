import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { getEmptyToolPermissionContext } from '../../Tool.js'
import { getTools } from '../../tools.js'
import { WebFetchTool } from './WebFetchTool.js'

const originalDisableWebFetch = process.env.CLAUDE_CODE_DISABLE_WEB_FETCH
const originalSimple = process.env.CLAUDE_CODE_SIMPLE

beforeEach(() => {
  delete process.env.CLAUDE_CODE_DISABLE_WEB_FETCH
  delete process.env.CLAUDE_CODE_SIMPLE
})

afterEach(() => {
  if (originalDisableWebFetch === undefined) {
    delete process.env.CLAUDE_CODE_DISABLE_WEB_FETCH
  } else {
    process.env.CLAUDE_CODE_DISABLE_WEB_FETCH = originalDisableWebFetch
  }
  if (originalSimple === undefined) {
    delete process.env.CLAUDE_CODE_SIMPLE
  } else {
    process.env.CLAUDE_CODE_SIMPLE = originalSimple
  }
})

describe('WebFetchTool CLAUDE_CODE_DISABLE_WEB_FETCH', () => {
  test('isEnabled re-reads the environment on each call', () => {
    expect(WebFetchTool.isEnabled()).toBe(true)

    process.env.CLAUDE_CODE_DISABLE_WEB_FETCH = '1'
    expect(WebFetchTool.isEnabled()).toBe(false)

    process.env.CLAUDE_CODE_DISABLE_WEB_FETCH = '0'
    expect(WebFetchTool.isEnabled()).toBe(true)

    process.env.CLAUDE_CODE_DISABLE_WEB_FETCH = 'true'
    expect(WebFetchTool.isEnabled()).toBe(false)
  })

  test('validateInput rejects requests while disabled', async () => {
    process.env.CLAUDE_CODE_DISABLE_WEB_FETCH = '1'

    const result = await WebFetchTool.validateInput({
      url: 'https://example.com',
      prompt: 'Summarize',
    })

    expect(result.result).toBe(false)
    if (!result.result) {
      expect(result.message).toContain('CLAUDE_CODE_DISABLE_WEB_FETCH')
    }
  })

  test('call rejects requests while disabled', async () => {
    process.env.CLAUDE_CODE_DISABLE_WEB_FETCH = '1'

    await expect(
      WebFetchTool.call(
        { url: 'https://example.com', prompt: 'Summarize' },
        {} as never,
      ),
    ).rejects.toThrow('WebFetch is disabled because CLAUDE_CODE_DISABLE_WEB_FETCH is set.')
  })

  test('getTools excludes WebFetch while disabled and includes it otherwise', () => {
    const context = getEmptyToolPermissionContext()
    expect(getTools(context).some(tool => tool.name === WebFetchTool.name)).toBe(true)

    process.env.CLAUDE_CODE_DISABLE_WEB_FETCH = '1'
    expect(getTools(context).some(tool => tool.name === WebFetchTool.name)).toBe(false)
  })
})
