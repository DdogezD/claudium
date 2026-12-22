import { expect, test } from 'bun:test'
import { resolveAlwaysLoad } from './client.js'
import {
  McpClaudeAIProxyServerConfigSchema,
  McpHTTPServerConfigSchema,
  McpSdkServerConfigSchema,
  McpServerConfigSchema,
  McpSSEIDEServerConfigSchema,
  McpSSEServerConfigSchema,
  McpStdioServerConfigSchema,
  McpWebSocketIDEServerConfigSchema,
  McpWebSocketServerConfigSchema,
} from './types.js'


test('all MCP transport config schemas accept alwaysLoad: true', () => {
  const baseConfigs: Array<{
    schema: { parse: (input: unknown) => { alwaysLoad?: boolean } }
    input: Record<string, unknown>
  }> = [
    {
      schema: McpStdioServerConfigSchema(),
      input: { type: 'stdio', command: 'node', alwaysLoad: true },
    },
    {
      schema: McpSSEServerConfigSchema(),
      input: { type: 'sse', url: 'https://example.com/sse', alwaysLoad: true },
    },
    {
      schema: McpSSEIDEServerConfigSchema(),
      input: {
        type: 'sse-ide',
        url: 'http://localhost:1234/sse',
        ideName: 'test',
        alwaysLoad: true,
      },
    },
    {
      schema: McpWebSocketIDEServerConfigSchema(),
      input: {
        type: 'ws-ide',
        url: 'ws://localhost:1234',
        ideName: 'test',
        alwaysLoad: true,
      },
    },
    {
      schema: McpHTTPServerConfigSchema(),
      input: {
        type: 'http',
        url: 'https://example.com/mcp',
        alwaysLoad: true,
      },
    },
    {
      schema: McpWebSocketServerConfigSchema(),
      input: { type: 'ws', url: 'ws://localhost:1234', alwaysLoad: true },
    },
    {
      schema: McpSdkServerConfigSchema(),
      input: { type: 'sdk', name: 'test', alwaysLoad: true },
    },
    {
      schema: McpClaudeAIProxyServerConfigSchema(),
      input: {
        type: 'claudeai-proxy',
        url: 'https://example.com/mcp',
        id: 'abc',
        alwaysLoad: true,
      },
    },
  ]

  for (const { schema, input } of baseConfigs) {
    expect(schema.parse(input).alwaysLoad).toBe(true)
  }
})

test('union McpServerConfigSchema preserves alwaysLoad', () => {
  const parsed = McpServerConfigSchema().parse({
    type: 'stdio',
    command: 'node',
    alwaysLoad: true,
  })
  expect(parsed).toMatchObject({ alwaysLoad: true })
})

test('resolveAlwaysLoad prefers tool meta and falls back to server config', () => {
  expect(
    resolveAlwaysLoad({ _meta: { 'anthropic/alwaysLoad': true } }, {}),
  ).toBe(true)
  expect(
    resolveAlwaysLoad({ _meta: { 'anthropic/alwaysLoad': false } }, {}),
  ).toBe(false)
  expect(resolveAlwaysLoad({}, { alwaysLoad: true })).toBe(true)
  expect(
    resolveAlwaysLoad({ _meta: { 'anthropic/alwaysLoad': true } }, { alwaysLoad: false }),
  ).toBe(true)
  expect(resolveAlwaysLoad({}, {})).toBe(false)
  expect(resolveAlwaysLoad({ _meta: {} }, { alwaysLoad: false })).toBe(false)
})
