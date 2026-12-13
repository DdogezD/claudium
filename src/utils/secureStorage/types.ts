/**
 * Types for the cross-platform secure credential store.
 *
 * On macOS credentials live in the Keychain; elsewhere they are written to
 * `~/.claude/.credentials.json` (mode 0600). All implementations persist the
 * same {@link SecureStorageData} JSON shape.
 */

/**
 * Persisted discovery state for an MCP server's OAuth flow.
 *
 * Only the URLs are persisted (not the full metadata blobs) to stay under the
 * macOS keychain's `security -i` stdin line limit.
 */
export type SecureStorageDiscoveryState = {
  authorizationServerUrl?: string
  resourceMetadataUrl?: string
  /** Present when restored from a full OAuthDiscoveryState. */
  resourceMetadata?: unknown
  /** Present when restored from a full OAuthDiscoveryState. */
  authorizationServerMetadata?: unknown
}

/**
 * Credentials and OAuth state for a single MCP server, keyed inside
 * `mcpOAuth` by the server key (name + config hash).
 */
export type SecureStorageMcpOAuthEntry = {
  serverName: string
  serverUrl: string
  accessToken: string
  refreshToken?: string
  /** Epoch milliseconds at which `accessToken` expires. */
  expiresAt: number
  scope?: string
  clientId?: string
  clientSecret?: string
  /** Scope requested during a step-up auth challenge. */
  stepUpScope?: string
  discoveryState?: SecureStorageDiscoveryState
}

/**
 * The full shape of the secure storage JSON document.
 */
export type SecureStorageData = {
  /** MCP server OAuth tokens, keyed by server key. */
  mcpOAuth?: Record<string, SecureStorageMcpOAuthEntry>
  /** Pre-configured MCP OAuth client secrets, keyed by server key. */
  mcpOAuthClientConfig?: Record<string, { clientSecret?: string }>
  /** Cached IdP id_tokens for XAA, keyed by normalized issuer. */
  mcpXaaIdp?: Record<string, { idToken: string; expiresAt: number }>
  /** IdP client secrets for XAA, keyed by normalized issuer. */
  mcpXaaIdpConfig?: Record<string, { clientSecret: string }>
  /**
   * Sensitive plugin/MCP option values. Top-level plugin options are keyed by
   * plugin id; per-server MCP secrets use a `${pluginId}/${server}` composite
   * key. Values are stringified.
   */
  pluginSecrets?: Record<string, Record<string, string>>
}

/**
 * A pluggable credential store implementation.
 */
export interface SecureStorage {
  /** Implementation name, used in fallback wrappers and logging. */
  name: string
  /** Synchronously read the stored document, or null if absent/corrupt. */
  read(): SecureStorageData | null
  /** Asynchronously read the stored document, or null if absent/corrupt. */
  readAsync(): Promise<SecureStorageData | null>
  /** Persist the document, reporting success and any non-fatal warning. */
  update(data: SecureStorageData): { success: boolean; warning?: string }
  /** Delete the stored document. Returns true on success (or if already gone). */
  delete(): boolean
}
