type OauthConfigType = 'prod' | 'staging' | 'local'

function getOauthConfigType(): OauthConfigType {
  return 'prod'
}

export function fileSuffixForOauthConfig(): string {
  switch (getOauthConfigType()) {
    case 'local': return '-local-oauth'
    case 'staging': return '-staging-oauth'
    case 'prod': return ''
  }
}

export const OAUTH_BETA_HEADER = 'oauth-2025-04-20' as const
export const CLAUDE_AI_INFERENCE_SCOPE = 'user:inference' as const
export const CLAUDE_AI_PROFILE_SCOPE = 'user:profile' as const

/**
 * Client ID Metadata Document URL for MCP OAuth (CIMD / SEP-991).
 */
export const MCP_CLIENT_METADATA_URL =
  'https://claude.ai/oauth/claude-code-client-metadata'

type OauthConfig = {
  BASE_API_URL: string
  /**
   * The claude.ai web origin. Used for links to /code, /settings/connectors.
   */
  CLAUDE_AI_ORIGIN: string
  MCP_PROXY_URL: string
  MCP_PROXY_PATH: string
}

const PROD_OAUTH_CONFIG = {
  BASE_API_URL: 'https://api.anthropic.com',
  CLAUDE_AI_ORIGIN: 'https://claude.ai',
  MCP_PROXY_URL: 'https://mcp-proxy.anthropic.com',
  MCP_PROXY_PATH: '/v1/mcp/{server_id}',
} as const

export function getOauthConfig(): OauthConfig {
  return PROD_OAUTH_CONFIG
}
