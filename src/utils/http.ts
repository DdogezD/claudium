/**
 * HTTP utility constants and helpers
 */

import axios from 'axios'
import { getAnthropicApiKey, getAnthropicAuthToken } from './auth.js'
import { getClaudeCodeUserAgent } from './userAgent.js'
import { getWorkload } from './workloadContext.js'

export function getUserAgent(): string {
  return getClaudeCodeUserAgent()
}

export function getMCPUserAgent(): string {
  return `${getClaudeCodeUserAgent()} MCP/1.0`
}

export function getWebFetchUserAgent(): string {
  const workload = getWorkload()
  return `ClaudeCodeFetch/${workload}`
}

export type AuthHeaders = {
  headers: Record<string, string>
  error?: string
}

/**
 * Get authentication headers for API requests using API key auth.
 * OAuth path has been stripped.
 */
export function getAuthHeaders(): AuthHeaders {
  const apiKey = getAnthropicApiKey()
  const token = getAnthropicAuthToken()
  if (!apiKey && !token) {
    return {
      headers: {},
      error: 'No API key or auth token available',
    }
  }
  const headers: Record<string, string> = {}
  if (apiKey) headers['x-api-key'] = apiKey
  if (token) headers['Authorization'] = `Bearer ${token}`
  return { headers }
}

/**
 * OAuth 401 retry has been stripped. Passes through to the request directly.
 */
export async function withOAuth401Retry<T>(
  request: () => Promise<T>,
  _opts?: { also403Revoked?: boolean },
): Promise<T> {
  return await request()
}
