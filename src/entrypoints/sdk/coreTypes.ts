// SDK Core Types - Common serializable types used by both SDK consumers and SDK builders.
//
// Types are generated from Zod schemas in coreSchemas.ts.
// To modify types:
// 1. Edit Zod schemas in coreSchemas.ts
// 2. Run: bun scripts/generate-sdk-types.ts
//
// Schemas are available in coreSchemas.ts for runtime validation but are not
// part of the public API.

// Re-export sandbox types for SDK consumers
export type {
  SandboxFilesystemConfig,
  SandboxIgnoreViolations,
  SandboxNetworkConfig,
  SandboxSettings,
} from '../sandboxTypes.js'
// Re-export all generated types
export * from './coreTypes.generated.js'
// Hook types inferred from the source-of-truth Zod schemas. The four base
// names below are exported explicitly so they override the looser
// placeholders in coreTypes.generated.ts (explicit exports win over `export *`).
export * from './coreTypes.hooks.js'
export type {
  AsyncHookJSONOutput,
  HookInput,
  HookJSONOutput,
  SyncHookJSONOutput,
} from './coreTypes.hooks.js'

// Re-export utility types that can't be expressed as Zod schemas
export type { NonNullableUsage } from './sdkUtilityTypes.js'

// Const arrays for runtime usage.
const GENERATED_HOOK_EVENT_NAMES = [
  'PreToolUse',
  'PostToolUse',
  'PostToolUseFailure',
  'Notification',
  'UserPromptSubmit',
  'SessionStart',
  'SessionEnd',
  'Stop',
  'StopFailure',
  'SubagentStart',
  'SubagentStop',
  'PreCompact',
  'PostCompact',
  'PermissionRequest',
  'PermissionDenied',
  'Setup',
  'TeammateIdle',
  'TaskCreated',
  'TaskCompleted',
  'Elicitation',
  'ElicitationResult',
  'ConfigChange',
  'WorktreeCreate',
  'WorktreeRemove',
  'InstructionsLoaded',
  'CwdChanged',
  'FileChanged',
] as const

// Include MessageDisplay at runtime so settings validation and hook-event
// emission accept it. The generated HookEvent union in this snapshot predates
// the event, so keep the array's static tuple type aligned with that union
// (runtime MessageDisplay handling uses dedicated types in utils/hooks.ts).
export const HOOK_EVENTS = [
  ...GENERATED_HOOK_EVENT_NAMES,
  'MessageDisplay',
] as unknown as typeof GENERATED_HOOK_EVENT_NAMES

export const EXIT_REASONS = [
  'clear',
  'resume',
  'logout',
  'prompt_input_exit',
  'other',
  'bypass_permissions_disabled',
] as const
