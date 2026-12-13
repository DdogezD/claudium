/**
 * Stub: Claude Desktop config import was stripped from this snapshot. The
 * `mcp add-from-claude-desktop` command still exists, so this returns an
 * empty map and the handler reports "No MCP servers found".
 */
import type { McpServerConfig } from '../services/mcp/types.js'

export async function readClaudeDesktopMcpServers(): Promise<
  Record<string, McpServerConfig>
> {
  return {}
}
