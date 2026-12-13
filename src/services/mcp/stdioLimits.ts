/**
 * Maximum size of a single stdio NDJSON frame buffered by an MCP transport.
 *
 * The SDK defaults to 10 MiB, but tool results (image/resource blobs) can
 * exceed that. Cap at 64 MiB to match the stderr accumulation cap in client.ts
 * while still rejecting unbounded output from a server that never sends a
 * newline.
 */
export const MCP_STDIO_MAX_FRAME_SIZE = 64 * 1024 * 1024
