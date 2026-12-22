import { afterEach, beforeEach, describe, expect, test } from 'bun:test'

const savedEnv = new Map<string, string | undefined>()
const savedArgv = [...process.argv]

function setEnv(key: string, value: string | undefined): void {
  if (!savedEnv.has(key)) {
    savedEnv.set(key, process.env[key])
  }
  if (value === undefined) {
    delete process.env[key]
  } else {
    process.env[key] = value
  }
}

beforeEach(() => {
  setEnv('CLAUDE_CODE_SAFE_MODE', undefined)
  setEnv('CLAUDE_CODE_SIMPLE', undefined)
  setEnv('CLAUDE_CODE_DISABLE_CLAUDE_MDS', undefined)
  setEnv('CLAUDE_CODE_DISABLE_AUTO_MEMORY', undefined)
  process.argv = [savedArgv[0]!, savedArgv[1]!]
})

afterEach(() => {
  for (const [key, value] of savedEnv) {
    if (value === undefined) {
      delete process.env[key]
    } else {
      process.env[key] = value
    }
  }
  savedEnv.clear()
  process.argv = [...savedArgv]
})

describe('safe mode helpers', () => {
  test('isSafeMode follows truthy env values and --safe-mode argv', async () => {
    const { isSafeMode } = await import('./envUtils.js')
    expect(isSafeMode()).toBe(false)

    for (const value of ['1', 'true', 'yes', 'on']) {
      process.env.CLAUDE_CODE_SAFE_MODE = value
      expect(isSafeMode()).toBe(true)
    }

    for (const value of ['0', 'false', 'no', 'off', '']) {
      process.env.CLAUDE_CODE_SAFE_MODE = value
      expect(isSafeMode()).toBe(false)
    }

    delete process.env.CLAUDE_CODE_SAFE_MODE
    process.argv.push('--safe-mode')
    expect(isSafeMode()).toBe(true)
  })

  test('applySafeModeEnv sets safe-mode gates without enabling SIMPLE', async () => {
    const { applySafeModeEnv, isSafeMode } = await import('./envUtils.js')

    applySafeModeEnv()

    expect(isSafeMode()).toBe(true)
    expect(process.env.CLAUDE_CODE_SAFE_MODE).toBe('1')
    expect(process.env.CLAUDE_CODE_DISABLE_CLAUDE_MDS).toBe('1')
    expect(process.env.CLAUDE_CODE_DISABLE_AUTO_MEMORY).toBe('1')
    expect(process.env.CLAUDE_CODE_SIMPLE).toBeUndefined()
  })

  test('ensureSafeModeEnv is a no-op unless safe mode was requested', async () => {
    const { ensureSafeModeEnv } = await import('./envUtils.js')

    ensureSafeModeEnv()
    expect(process.env.CLAUDE_CODE_SAFE_MODE).toBeUndefined()
    expect(process.env.CLAUDE_CODE_DISABLE_CLAUDE_MDS).toBeUndefined()
    expect(process.env.CLAUDE_CODE_DISABLE_AUTO_MEMORY).toBeUndefined()

    process.argv.push('--safe-mode')
    ensureSafeModeEnv()
    expect(process.env.CLAUDE_CODE_SAFE_MODE).toBe('1')
    expect(process.env.CLAUDE_CODE_DISABLE_CLAUDE_MDS).toBe('1')
    expect(process.env.CLAUDE_CODE_DISABLE_AUTO_MEMORY).toBe('1')
    expect(process.env.CLAUDE_CODE_SIMPLE).toBeUndefined()
  })
})
