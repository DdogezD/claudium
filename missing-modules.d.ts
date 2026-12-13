// Ambient declarations for modules that exist upstream but were trimmed from
// this snapshot. They are only reached from feature-gated (CHICAGO_MCP) or
// ant-only paths that never execute in external builds, and the bundler
// dead-code-eliminates them, so they are absent at runtime. Declaring every
// referenced symbol as `any` keeps tsc from inventing wrong shapes while still
// letting the real code path through.

declare module '@ant/computer-use-mcp' {
  export const API_RESIZE_PARAMS: any
  export const DEFAULT_GRANT_FLAGS: any
  export const createComputerUseMcpServer: any
  export const bindSessionContext: any
  export const buildComputerUseTools: any
  export const targetImageSize: any
  export type ComputerExecutor = any
  export type ComputerUseSessionContext = any
  export type CuCallToolResult = any
  export type DisplayGeometry = any
  export type FrontmostApp = any
  export type InstalledApp = any
  export type ResolvePrepareCaptureResult = any
  export type RunningApp = any
  export type ScreenshotDims = any
  export type ScreenshotResult = any
}

declare module '@ant/computer-use-mcp/types' {
  export const DEFAULT_GRANT_FLAGS: any
  export type ComputerUseHostAdapter = any
  export type CoordinateMode = any
  export type CuPermissionRequest = any
  export type CuPermissionResponse = any
  export type CuSubGates = any
  export type Logger = any
}

declare module '@ant/computer-use-mcp/sentinelApps' {
  export const getSentinelCategory: any
}

declare module '@ant/computer-use-swift' {
  export const ComputerUseAPI: any
  // Consumers also use these names in type position.
  export type ComputerUseAPI = any
}

declare module '@ant/computer-use-input' {
  export const ComputerUseInput: any
  export const ComputerUseInputAPI: any
  // Consumers also use these names in type position.
  export type ComputerUseInput = any
  export type ComputerUseInputAPI = any
}

declare module 'image-processor-napi' {
  const mod: any
  export = mod
}
declare module 'audio-capture-napi' {
  const mod: any
  export = mod
}
declare module 'url-handler-napi' {
  const mod: any
  export = mod
}

// Markdown documents imported as bundled skill text (Bun inlines them).
declare module '*.md' {
  const content: string
  export default content
}
