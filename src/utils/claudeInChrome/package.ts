export function getClaudeInChromePackage() { return null }

type ClaudeForChromePackage = {
  BROWSER_TOOLS?: { name: string }[]
  createClaudeForChromeMcpServer: (
    ...args: unknown[]
  ) => { connect: (transport: unknown) => Promise<void>; close: () => Promise<void> }
}

/**
 * Stub: the `@ant/claude-for-chrome-mcp` package was stripped from this
 * snapshot. Dead path — reached only when a Claude-in-Chrome MCP server exists,
 * which `isClaudeInChromeMCPServer()` never reports here.
 */
export async function importClaudeForChromePackage(): Promise<ClaudeForChromePackage> {
  return {
    createClaudeForChromeMcpServer: () => ({
      connect: async () => {},
      close: async () => {},
    }),
  }
}
