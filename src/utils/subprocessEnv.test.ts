import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { getSessionId } from '../bootstrap/state.js'
import {
  buildSessionEnvOverrides,
  subprocessEnv,
} from './subprocessEnv.js'

const saved = new Map<string, string | undefined>()

function setEnv(key: string, value: string | undefined): void {
  if (!saved.has(key)) saved.set(key, process.env[key])
  if (value === undefined) delete process.env[key]
  else process.env[key] = value
}

beforeEach(() => {
  setEnv('CLAUDE_CODE_SESSION_ID', undefined)
  setEnv('CLAUDE_CODE_SUBPROCESS_ENV_SCRUB', undefined)
})

afterEach(() => {
  for (const [key, value] of saved) {
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
  saved.clear()
})

describe('CLAUDE_CODE_SESSION_ID injection', () => {
  test('buildSessionEnvOverrides injects the session id', () => {
    const overrides = buildSessionEnvOverrides()
    expect(overrides.CLAUDE_CODE_SESSION_ID).toBe(getSessionId())
  })

  test('explicit override wins over the session id', () => {
    const overrides = buildSessionEnvOverrides({
      CLAUDE_CODE_SESSION_ID: 'explicit-id',
    })
    expect(overrides.CLAUDE_CODE_SESSION_ID).toBe('explicit-id')
  })

  test('subprocessEnv exposes the session id to child processes', () => {
    const env = subprocessEnv()
    expect(env.CLAUDE_CODE_SESSION_ID).toBe(getSessionId())
  })

  test('session id survives secret scrubbing', () => {
    process.env.CLAUDE_CODE_SUBPROCESS_ENV_SCRUB = '1'
    const env = subprocessEnv({ ANTHROPIC_API_KEY: 'secret' })
    expect(env.ANTHROPIC_API_KEY).toBeUndefined()
    expect(env.CLAUDE_CODE_SESSION_ID).toBe(getSessionId())
  })

  test('explicit subprocessEnv override is preserved', () => {
    const env = subprocessEnv({ CLAUDE_CODE_SESSION_ID: 'custom-session' })
    expect(env.CLAUDE_CODE_SESSION_ID).toBe('custom-session')
  })
})
