/**
 * MCP view-layer type definitions.
 *
 * These describe the server descriptors consumed by the /mcp components
 * (MCPListPanel, MCPSettings, MCP*ServerMenu, MCPToolListView,
 * MCPToolDetailView) and produced by MCPSettings / extractAgentMcpServers.
 *
 * Only lower-level modules are imported here to avoid dependency cycles.
 */

import type {
  ConfigScope,
  MCPServerConnection,
  McpClaudeAIProxyServerConfig,
  McpHTTPServerConfig,
  McpSSEServerConfig,
  McpStdioServerConfig,
} from '../../services/mcp/types.js'

/**
 * Common fields shared by every server descriptor shown in the MCP UI.
 */
type BaseServerInfo = {
  name: string
  /** Live connection state for this server. */
  client: MCPServerConnection
  /** Config scope the server was loaded from. */
  scope: ConfigScope
  /** Whether OAuth credentials are present (remote transports only). */
  isAuthenticated?: boolean
}

/** A stdio (local command) MCP server. */
export type StdioServerInfo = BaseServerInfo & {
  transport: 'stdio'
  config: McpStdioServerConfig
}

/** An SSE transport MCP server. */
export type SSEServerInfo = BaseServerInfo & {
  transport: 'sse'
  config: McpSSEServerConfig
}

/** A streamable HTTP transport MCP server. */
export type HTTPServerInfo = BaseServerInfo & {
  transport: 'http'
  config: McpHTTPServerConfig
}

/** A Claude.ai proxy MCP server. */
export type ClaudeAIServerInfo = BaseServerInfo & {
  transport: 'claudeai-proxy'
  config: McpClaudeAIProxyServerConfig
}

/** Any server descriptor rendered by the MCP management UI. */
export type ServerInfo =
  | StdioServerInfo
  | SSEServerInfo
  | HTTPServerInfo
  | ClaudeAIServerInfo

/**
 * A server defined inline in an agent's frontmatter. Grouped by name across
 * source agents; listed separately from the configured servers.
 */
export type AgentMcpServerInfo = {
  name: string
  /** Agent types (agentType) that declare this server. */
  sourceAgents: string[]
  transport: 'stdio' | 'sse' | 'http' | 'ws'
  /** Whether the server may require authentication before connecting. */
  needsAuth: boolean
  /** Command for stdio transports. */
  command?: string
  /** URL for sse/http/ws transports. */
  url?: string
  /** Whether credentials are already available (remote transports). */
  isAuthenticated?: boolean
}

/**
 * Navigation state for the /mcp settings flow.
 */
export type MCPViewState =
  | { type: 'list'; defaultTab?: string }
  | { type: 'server-menu'; server: ServerInfo }
  | { type: 'server-tools'; server: ServerInfo }
  | { type: 'server-tool-detail'; server: ServerInfo; toolIndex: number }
  | { type: 'agent-server-menu'; agentServer: AgentMcpServerInfo }
