import React from 'react'
import type { McpServerConfig } from '../services/mcp/types.js'

/**
 * Stub: Claude Desktop import UI was stripped from this snapshot. The
 * `mcp add-from-claude-desktop` handler still renders it (with an empty server
 * map from the stubbed reader), so accept the props it receives.
 */
export function MCPServerDesktopImportDialog(_props: {
  servers: Record<string, McpServerConfig>
  scope: string
  onDone: () => void
}) { return null }
