/**
 * Unified item model for the "Installed" list in the /plugin UI, where
 * plugins and MCP servers are shown together.
 */

import type { MCPServerConnection } from '../../services/mcp/types.js'
import type { LoadedPlugin, PluginError } from '../../types/plugin.js'
import type { PersistablePluginScope } from '../../utils/plugins/pluginIdentifier.js'

/** Status of an MCP server as rendered in the installed list. */
export type UnifiedMcpStatus =
  | 'connected'
  | 'disabled'
  | 'pending'
  | 'needs-auth'
  | 'failed'

/** Scope label used for grouping in the installed list. */
export type UnifiedItemScope =
  | 'flagged'
  | 'project'
  | 'local'
  | 'user'
  | 'enterprise'
  | 'claudeai'
  | 'managed'
  | 'dynamic'
  | 'builtin'

/** A successfully loaded plugin. */
export type UnifiedPluginItem = {
  type: 'plugin'
  id: string
  name: string
  description?: string
  marketplace: string
  // Loaded plugins come from installed_plugins.json / V2 data, so their
  // scope is always one of these (never the MCP-only or display-only labels).
  scope: 'user' | 'project' | 'local' | 'managed' | 'builtin'
  isEnabled: boolean
  errorCount: number
  errors: PluginError[]
  plugin: LoadedPlugin
  pendingEnable?: boolean
  pendingUpdate?: boolean
  /** Pending (not yet applied) enable/disable toggle. */
  pendingToggle?: 'will-enable' | 'will-disable'
}

/** A plugin that failed to load entirely (surfaced from orphan errors). */
export type UnifiedFailedPluginItem = {
  type: 'failed-plugin'
  id: string
  name: string
  marketplace: string
  // Derived from getPluginEditableScopes(), which only yields persisted scopes.
  scope: PersistablePluginScope
  errorCount: number
  errors: PluginError[]
}

/** A plugin removed from its marketplace ("flagged"). */
export type UnifiedFlaggedPluginItem = {
  type: 'flagged-plugin'
  id: string
  name: string
  marketplace: string
  scope: 'flagged'
  reason: string
  text: string
  flaggedAt: string
}

/** An MCP server, either standalone or indented under its owning plugin. */
export type UnifiedMcpItem = {
  type: 'mcp'
  id: string
  name: string
  description?: string
  scope: UnifiedItemScope
  status: UnifiedMcpStatus
  client: MCPServerConnection
  /** True when this server is a child of a plugin and rendered indented. */
  indented?: boolean
}

export type UnifiedInstalledItem =
  | UnifiedPluginItem
  | UnifiedFailedPluginItem
  | UnifiedFlaggedPluginItem
  | UnifiedMcpItem
