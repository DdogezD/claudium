export async function startClaudeInChromeMcpServer() { return { server: null, port: 0 } }
export function stopClaudeInChromeMcpServer() {}
export function isClaudeInChromeMcpServerRunning() { return false }

/**
 * Stub: the Claude-in-Chrome MCP server was stripped from this snapshot.
 * `isClaudeInChromeMCPServer()` always returns false, so this path is never
 * reached at runtime (see services/mcp/client.ts).
 */
export function createChromeContext(
  _env?: Record<string, string>,
): Record<string, unknown> {
  return {}
}

/**
 * Stub: the Claude-in-Chrome MCP server was stripped from this snapshot.
 * Only reached via the `--claude-in-chrome-mcp` CLI flag, which is dead here.
 */
export async function runClaudeInChromeMcpServer(): Promise<void> {}
