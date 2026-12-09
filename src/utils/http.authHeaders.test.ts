import { afterAll, beforeEach, describe, expect, test } from 'bun:test'
import { getAnthropicAuthToken, hasConflictingAnthropicCredentials, isAnthropicAuthEnabled } from './auth.js'
import { getAuthHeaders } from './http.js'

const keys = ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_BASE_URL'] as const
const original = Object.fromEntries(keys.map(key => [key, process.env[key]]))

beforeEach(() => {
  for (const key of keys) delete process.env[key]
})

afterAll(() => {
  for (const key of keys) {
    if (original[key] === undefined) delete process.env[key]
    else process.env[key] = original[key]
  }
})

describe('credential presence', () => {
  test('reports the bearer token without an API key', () => {
    process.env.ANTHROPIC_AUTH_TOKEN = 'fake-token'
    expect(getAnthropicAuthToken()).toBe('fake-token')
    expect(getAuthHeaders()).toEqual({ headers: { Authorization: 'Bearer fake-token' } })
  })

  test('keeps the API key header when both are set', () => {
    process.env.ANTHROPIC_API_KEY = 'fake-key'
    process.env.ANTHROPIC_AUTH_TOKEN = 'fake-token'
    expect(getAuthHeaders()).toEqual({
      headers: { 'x-api-key': 'fake-key', Authorization: 'Bearer fake-token' },
    })
  })

  test('still reports missing credentials when neither is set', () => {
    expect(getAnthropicAuthToken()).toBeNull()
    expect(getAuthHeaders()).toEqual({
      headers: {},
      error: 'No API key or auth token available',
    })
  })

  test('treats either credential as enabling auth', () => {
    expect(isAnthropicAuthEnabled()).toBe(false)
    process.env.ANTHROPIC_API_KEY = 'fake-key'
    expect(isAnthropicAuthEnabled()).toBe(true)
    delete process.env.ANTHROPIC_API_KEY
    process.env.ANTHROPIC_AUTH_TOKEN = 'fake-token'
    expect(isAnthropicAuthEnabled()).toBe(true)
    delete process.env.ANTHROPIC_AUTH_TOKEN
    process.env.ANTHROPIC_BASE_URL = 'https://gateway.test'
    expect(isAnthropicAuthEnabled()).toBe(true)
  })

  test('flags only the configuration with both credentials set', () => {
    expect(hasConflictingAnthropicCredentials()).toBe(false)
    process.env.ANTHROPIC_API_KEY = 'fake-key'
    expect(hasConflictingAnthropicCredentials()).toBe(false)
    process.env.ANTHROPIC_AUTH_TOKEN = 'fake-token'
    expect(hasConflictingAnthropicCredentials()).toBe(true)
  })
})
