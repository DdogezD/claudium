/* eslint-disable custom-rules/no-process-exit -- CLI subcommand handler intentionally exits */

import { jsonStringify } from '../../utils/slowOperations.js'

// Stubbed: all OAuth-based auth removed. Only ANTHROPIC_API_KEY and
// ANTHROPIC_AUTH_TOKEN are supported.

export async function installOAuthTokens(...args: any[]): Promise<void> {
  // Stubbed: no OAuth
}

export async function authLogin({
  email,
  sso,
  console: useConsole,
  claudeai,
}: {
  email?: string
  sso?: boolean
  console?: boolean
  claudeai?: boolean
}): Promise<void> {
  process.stderr.write(
    'Login via OAuth is not available in this build.\n' +
      'Set the ANTHROPIC_API_KEY environment variable instead.\n',
  )
  process.exit(1)
}

export async function authStatus(opts: {
  json?: boolean
  text?: boolean
}): Promise<void> {
  const hasApiKey = !!process.env.ANTHROPIC_API_KEY
  const hasAuthToken = !!process.env.ANTHROPIC_AUTH_TOKEN
  const conflict = hasApiKey && hasAuthToken
  const loggedIn = (hasApiKey || hasAuthToken) && !conflict

  if (opts.text) {
    if (conflict) {
      process.stdout.write(
        'Both ANTHROPIC_API_KEY and ANTHROPIC_AUTH_TOKEN are set. Unset one of them.\n',
      )
    } else if (hasApiKey) {
      process.stdout.write('API key: ANTHROPIC_API_KEY\n')
    } else if (hasAuthToken) {
      process.stdout.write('Auth token: ANTHROPIC_AUTH_TOKEN\n')
    } else {
      process.stdout.write(
        'Not logged in. Set ANTHROPIC_API_KEY or ANTHROPIC_AUTH_TOKEN environment variable.\n',
      )
    }
  } else {
    const output: Record<string, string | boolean | null> = {
      loggedIn,
      authMethod: conflict
        ? 'conflict'
        : hasApiKey
          ? 'api_key'
          : hasAuthToken
            ? 'auth_token'
            : 'none',
      apiProvider: 'firstParty',
    }
    process.stdout.write(jsonStringify(output, null, 2) + '\n')
  }
  process.exit(loggedIn ? 0 : 1)
}

export async function authLogout(): Promise<void> {
  process.stdout.write(
    'Logout is not applicable when using ANTHROPIC_API_KEY.\n',
  )
  process.exit(0)
}
