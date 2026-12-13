import React from 'react'
export function renderChromeTool() { return null }
export function isChromeTool() { return false }
export function CHROME_TOOL_NAMES() { return [] }

/**
 * Stub: the Claude-in-Chrome tool rendering overrides were stripped from this
 * snapshot. Dead path — only spread when a Claude-in-Chrome MCP server is
 * connected, which `isClaudeInChromeMCPServer()` never reports here.
 */
export function getClaudeInChromeMCPToolOverrides(
  toolName: string,
): {
  userFacingName: (input?: Record<string, unknown>) => string
  renderToolUseMessage: (
    input: Record<string, unknown>,
    options: { verbose: boolean },
  ) => React.ReactNode
  renderToolUseTag: (
    input: Partial<Record<string, unknown>>,
  ) => React.ReactNode
  renderToolResultMessage: (
    output: string,
    progressMessagesForMessage: unknown[],
    options: { verbose: boolean },
  ) => React.ReactNode
} {
  return {
    userFacingName: () => `Claude in Chrome[${toolName.replace(/_mcp$/, '')}]`,
    renderToolUseMessage: () => null,
    renderToolUseTag: () => null,
    renderToolResultMessage: () => null,
  }
}
