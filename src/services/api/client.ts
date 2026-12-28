import Anthropic, { type ClientOptions } from '@anthropic-ai/sdk'
import { randomUUID } from 'crypto'
import {
  getAnthropicApiKey,
  getApiKeyFromApiKeyHelper,
  getApiKeyFromApiKeyHelperCached,
  getConfiguredApiKeyHelper,
} from 'src/utils/auth.js'
import { getUserAgent } from 'src/utils/http.js'
import { isFirstPartyAnthropicBaseUrl } from 'src/utils/model/providers.js'
import { getProxyFetchOptions } from 'src/utils/proxy.js'
import {
  getIsNonInteractiveSession,
  getSessionId,
} from '../../bootstrap/state.js'
import { isDebugToStdErr, logForDebugging } from '../../utils/debug.js'
import { isEnvTruthy } from '../../utils/envUtils.js'

/**
 * Environment variables:
 * - ANTHROPIC_API_KEY: Required for direct API access
 */

function createStderrLogger(): ClientOptions['logger'] {
  return {
    error: (msg, ...args) =>
      // biome-ignore lint/suspicious/noConsole:: intentional console output -- SDK logger must use console
      console.error('[Anthropic SDK ERROR]', msg, ...args),
    // biome-ignore lint/suspicious/noConsole:: intentional console output -- SDK logger must use console
    warn: (msg, ...args) => console.error('[Anthropic SDK WARN]', msg, ...args),
    // biome-ignore lint/suspicious/noConsole:: intentional console output -- SDK logger must use console
    info: (msg, ...args) => console.error('[Anthropic SDK INFO]', msg, ...args),
    debug: (msg, ...args) =>
      // biome-ignore lint/suspicious/noConsole:: intentional console output -- SDK logger must use console
      console.error('[Anthropic SDK DEBUG]', msg, ...args),
  }
}

export async function getAnthropicClient({
  apiKey,
  maxRetries,
  model,
  fetchOverride,
  source,
}: {
  apiKey?: string
  maxRetries: number
  model?: string
  fetchOverride?: ClientOptions['fetch']
  source?: string
}): Promise<Anthropic> {
  const containerId = process.env.CLAUDE_CODE_CONTAINER_ID
  const clientApp = process.env.CLAUDE_AGENT_SDK_CLIENT_APP
  const customHeaders = getCustomHeaders()
  const resolvedApiKey = apiKey || getAnthropicApiKey()
  const defaultHeaders: { [key: string]: string | null } = {
    'x-app': 'cli',
    'User-Agent': getUserAgent(),
    'X-Claude-Code-Session-Id': getSessionId(),
    ...customHeaders,
    ...(containerId ? { 'x-claude-container-id': containerId } : {}),
    // SDK consumers can identify their app/library for backend analytics
    ...(clientApp ? { 'x-client-app': clientApp } : {}),
  }
  if (
    resolvedApiKey &&
    !hasHeaderCaseInsensitive(defaultHeaders, 'x-api-key')
  ) {
    defaultHeaders['x-api-key'] = resolvedApiKey
  }

  // Log API client configuration for HFI debugging
  logForDebugging(
    `[API:request] Creating client, ANTHROPIC_CUSTOM_HEADERS present: ${!!process.env.ANTHROPIC_CUSTOM_HEADERS}, has Authorization header: ${!!customHeaders['Authorization']}`,
  )

  // Add additional protection header if enabled via env var
  const additionalProtectionEnabled = isEnvTruthy(
    process.env.CLAUDE_CODE_ADDITIONAL_PROTECTION,
  )
  if (additionalProtectionEnabled) {
    defaultHeaders['x-anthropic-additional-protection'] = 'true'
  }

  const token = await configureApiKeyHeaders(
    defaultHeaders,
    getIsNonInteractiveSession(),
  )
  // SDK 1.x derives a Bearer header from `apiKey`; keep the CLI's explicit
  // x-api-key and Authorization headers instead of sending both identities.
  if (!hasHeaderCaseInsensitive(defaultHeaders, 'authorization')) {
    defaultHeaders['Authorization'] = null
  }
  const resolvedFetch = buildFetch(fetchOverride, source)

  const ARGS = {
    defaultHeaders,
    maxRetries,
    timeout: parseInt(process.env.API_TIMEOUT_MS || String(600 * 1000), 10),
    dangerouslyAllowBrowser: true,
    fetchOptions: getProxyFetchOptions({
      forAnthropicAPI: true,
    }) as ClientOptions['fetchOptions'],
    ...(resolvedFetch && {
      fetch: resolvedFetch,
    }),
  }
  const clientConfig: ConstructorParameters<typeof Anthropic>[0] = {
    // An explicit credential keeps the SDK from resolving its own default
    // credential chain when the CLI has no credentials configured.
    ...(resolvedApiKey
      ? { apiKey: resolvedApiKey }
      : token
        ? { authToken: token }
        : { apiKey: '' }),
    ...ARGS,
    ...(isDebugToStdErr() && { logger: createStderrLogger() }),
  }

  return new Anthropic(clientConfig)
}

function hasHeaderCaseInsensitive(
  headers: Record<string, string | null>,
  name: string,
): boolean {
  const lowerName = name.toLowerCase()
  return Object.keys(headers).some(key => key.toLowerCase() === lowerName)
}

function deleteHeaderCaseInsensitive(
  headers: Record<string, string | null>,
  name: string,
): void {
  const lowerName = name.toLowerCase()
  for (const key of Object.keys(headers)) {
    if (key.toLowerCase() === lowerName) {
      delete headers[key]
    }
  }
}

async function configureApiKeyHeaders(
  headers: Record<string, string | null>,
  isNonInteractiveSession: boolean,
): Promise<string | null> {
  const token =
    process.env.ANTHROPIC_AUTH_TOKEN ||
    (await getApiKeyFromApiKeyHelper(isNonInteractiveSession))
  if (token) {
    deleteHeaderCaseInsensitive(headers, 'Authorization')
    headers['Authorization'] = `Bearer ${token}`
    return token
  }
  return null
}

export function getAnthropicRequestHeaders(): Headers | null {
  const headers = new Headers()
  for (const [name, value] of Object.entries(getCustomHeaders())) {
    headers.set(name, value)
  }
  const apiKey = getAnthropicApiKey()
  if (apiKey && !headers.has('x-api-key')) headers.set('x-api-key', apiKey)
  let token = process.env.ANTHROPIC_AUTH_TOKEN
  if (!token && getConfiguredApiKeyHelper()) {
    const cached = getApiKeyFromApiKeyHelperCached()
    if (!cached?.trim()) return null
    token = cached
  }
  if (token) headers.set('authorization', `Bearer ${token}`)
  if (!headers.has('x-app')) headers.set('x-app', 'cli')
  if (!headers.has('user-agent')) headers.set('user-agent', getUserAgent())
  if (!headers.has('x-claude-code-session-id')) {
    headers.set('x-claude-code-session-id', getSessionId())
  }
  if (process.env.CLAUDE_CODE_CONTAINER_ID) {
    headers.set('x-claude-container-id', process.env.CLAUDE_CODE_CONTAINER_ID)
  }
  if (process.env.CLAUDE_AGENT_SDK_CLIENT_APP) {
    headers.set('x-client-app', process.env.CLAUDE_AGENT_SDK_CLIENT_APP)
  }
  if (isEnvTruthy(process.env.CLAUDE_CODE_ADDITIONAL_PROTECTION)) {
    headers.set('x-anthropic-additional-protection', 'true')
  }
  return headers
}

function getCustomHeaders(): Record<string, string> {
  const customHeaders: Record<string, string> = {}
  const customHeadersEnv = process.env.ANTHROPIC_CUSTOM_HEADERS

  if (!customHeadersEnv) return customHeaders

  // Split by newlines to support multiple headers
  const headerStrings = customHeadersEnv.split(/\n|\r\n/)

  for (const headerString of headerStrings) {
    if (!headerString.trim()) continue

    // Parse header in format "Name: Value" (curl style). Split on first `:`
    // then trim — avoids regex backtracking on malformed long header lines.
    const colonIdx = headerString.indexOf(':')
    if (colonIdx === -1) continue
    const name = headerString.slice(0, colonIdx).trim()
    const value = headerString.slice(colonIdx + 1).trim()
    if (name) {
      customHeaders[name] = value
    }
  }

  return customHeaders
}

export const CLIENT_REQUEST_ID_HEADER = 'x-client-request-id'

function buildFetch(
  fetchOverride: ClientOptions['fetch'],
  source: string | undefined,
): ClientOptions['fetch'] {
  // eslint-disable-next-line eslint-plugin-n/no-unsupported-features/node-builtins
  const inner = fetchOverride ?? globalThis.fetch
  // Only send to the first-party API — unknown headers risk rejection by
  // strict proxies (inc-4029 class).
  const injectClientRequestId = isFirstPartyAnthropicBaseUrl()
  return (input, init) => {
    // eslint-disable-next-line eslint-plugin-n/no-unsupported-features/node-builtins
    const headers = new Headers(init?.headers)
    // Generate a client-side request ID so timeouts (which return no server
    // request ID) can still be correlated with server logs by the API team.
    // Callers that want to track the ID themselves can pre-set the header.
    if (injectClientRequestId && !headers.has(CLIENT_REQUEST_ID_HEADER)) {
      headers.set(CLIENT_REQUEST_ID_HEADER, randomUUID())
    }
    try {
      // eslint-disable-next-line eslint-plugin-n/no-unsupported-features/node-builtins
      const url = input instanceof Request ? input.url : String(input)
      const id = headers.get(CLIENT_REQUEST_ID_HEADER)
      logForDebugging(
        `[API REQUEST] ${new URL(url).pathname}${id ? ` ${CLIENT_REQUEST_ID_HEADER}=${id}` : ''} source=${source ?? 'unknown'}`,
      )
    } catch {
      // never let logging crash the fetch
    }
    return inner(input, { ...init, headers })
  }
}
