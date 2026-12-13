/**
 * Shared LSP (Language Server Protocol) configuration and runtime types.
 *
 * These are the type-only pieces used by the LSP server manager, individual
 * server instances, and the plugin integration layer. Keeping them in a
 * dependency-free module avoids import cycles between those components.
 */

/**
 * Lifecycle state of a single LSP server instance.
 *
 * Transitions:
 *   stopped -> starting -> running -> stopping -> stopped
 * Any state may transition to 'error' when startup/shutdown/handshake fails.
 */
export type LspServerState =
  | 'stopped'
  | 'starting'
  | 'running'
  | 'stopping'
  | 'error'

/**
 * Configuration for a single LSP server, as declared by a plugin (via
 * `.lsp.json` or the `lspServers` manifest field) before scoping.
 */
export type LspServerConfig = {
  /** Command used to launch the language server (e.g. "typescript-language-server"). */
  command: string
  /** Command-line arguments passed to the server. */
  args?: string[]
  /** Mapping from file extension to LSP language id. Required, non-empty. */
  extensionToLanguage: Record<string, string>
  /** Communication transport. Defaults to 'stdio'. */
  transport?: 'stdio' | 'socket'
  /** Environment variables set when spawning the server. */
  env?: Record<string, string>
  /** Options passed to the server in the `initialize` request. */
  initializationOptions?: unknown
  /** Settings pushed to the server via `workspace/didChangeConfiguration`. */
  settings?: unknown
  /** Workspace folder path used as the server working directory. */
  workspaceFolder?: string
  /** Maximum time to wait for startup, in milliseconds. */
  startupTimeout?: number
  /** Maximum time to wait for graceful shutdown, in milliseconds. */
  shutdownTimeout?: number
  /** Whether to restart the server if it crashes. */
  restartOnCrash?: boolean
  /** Maximum number of restart attempts before giving up. */
  maxRestarts?: number
}

/**
 * Plugin scope attached to a server config. Mirrors the MCP config scope
 * vocabulary; plugin-provided servers use 'dynamic'.
 */
export type LspServerScope =
  | 'local'
  | 'user'
  | 'project'
  | 'dynamic'
  | 'enterprise'
  | 'claudeai'
  | 'managed'
  | 'builtin'

/**
 * An {@link LspServerConfig} annotated with the scope it came from and the
 * source (plugin name) that declared it. Server names are prefixed with the
 * scope/source to avoid collisions between plugins.
 */
export type ScopedLspServerConfig = LspServerConfig & {
  scope: LspServerScope
  /** Identifier of the declaring plugin (used for namespacing/debugging). */
  source: string
}
