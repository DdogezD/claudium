// SDK Hook Input & Output Types
//
// These types are inferred from the Zod schemas in coreSchemas.ts so that the
// TypeScript shapes always match runtime validation. Schemas are imported
// type-only to keep the Zod runtime out of the type barrel.

import type { z } from 'zod/v4'
import type { PermissionUpdate } from '../../types/permissions.js'
import type {
  AsyncHookJSONOutputSchema,
  ConfigChangeHookInputSchema,
  CwdChangedHookInputSchema,
  ElicitationHookInputSchema,
  ElicitationResultHookInputSchema,
  FileChangedHookInputSchema,
  HookInputSchema,
  HookJSONOutputSchema,
  InstructionsLoadedHookInputSchema,
  NotificationHookInputSchema,
  PermissionDeniedHookInputSchema,
  PermissionRequestHookInputSchema,
  PostCompactHookInputSchema,
  PostToolUseFailureHookInputSchema,
  PostToolUseHookInputSchema,
  PreCompactHookInputSchema,
  PreToolUseHookInputSchema,
  SessionEndHookInputSchema,
  SessionStartHookInputSchema,
  SetupHookInputSchema,
  StopFailureHookInputSchema,
  StopHookInputSchema,
  SubagentStartHookInputSchema,
  SubagentStopHookInputSchema,
  SyncHookJSONOutputSchema,
  TaskCompletedHookInputSchema,
  TaskCreatedHookInputSchema,
  TeammateIdleHookInputSchema,
  UserPromptSubmitHookInputSchema,
} from './coreSchemas.js'

export type PreToolUseHookInput = z.infer<
  ReturnType<typeof PreToolUseHookInputSchema>
>

export type PostToolUseHookInput = z.infer<
  ReturnType<typeof PostToolUseHookInputSchema>
>

export type PostToolUseFailureHookInput = z.infer<
  ReturnType<typeof PostToolUseFailureHookInputSchema>
>

export type PermissionDeniedHookInput = z.infer<
  ReturnType<typeof PermissionDeniedHookInputSchema>
>

export type NotificationHookInput = z.infer<
  ReturnType<typeof NotificationHookInputSchema>
>

export type UserPromptSubmitHookInput = z.infer<
  ReturnType<typeof UserPromptSubmitHookInputSchema>
>

export type SessionStartHookInput = z.infer<
  ReturnType<typeof SessionStartHookInputSchema>
>

export type SessionEndHookInput = z.infer<
  ReturnType<typeof SessionEndHookInputSchema>
>

export type SetupHookInput = z.infer<ReturnType<typeof SetupHookInputSchema>>

export type StopHookInput = z.infer<ReturnType<typeof StopHookInputSchema>>

export type StopFailureHookInput = z.infer<
  ReturnType<typeof StopFailureHookInputSchema>
>

export type SubagentStartHookInput = z.infer<
  ReturnType<typeof SubagentStartHookInputSchema>
>

export type SubagentStopHookInput = z.infer<
  ReturnType<typeof SubagentStopHookInputSchema>
>

export type PreCompactHookInput = z.infer<
  ReturnType<typeof PreCompactHookInputSchema>
>

export type PostCompactHookInput = z.infer<
  ReturnType<typeof PostCompactHookInputSchema>
>

export type PermissionRequestHookInput = z.infer<
  ReturnType<typeof PermissionRequestHookInputSchema>
>

export type TeammateIdleHookInput = z.infer<
  ReturnType<typeof TeammateIdleHookInputSchema>
>

export type TaskCreatedHookInput = z.infer<
  ReturnType<typeof TaskCreatedHookInputSchema>
>

export type TaskCompletedHookInput = z.infer<
  ReturnType<typeof TaskCompletedHookInputSchema>
>

export type ElicitationHookInput = z.infer<
  ReturnType<typeof ElicitationHookInputSchema>
>

export type ElicitationResultHookInput = z.infer<
  ReturnType<typeof ElicitationResultHookInputSchema>
>

export type ConfigChangeHookInput = z.infer<
  ReturnType<typeof ConfigChangeHookInputSchema>
>

export type InstructionsLoadedHookInput = z.infer<
  ReturnType<typeof InstructionsLoadedHookInputSchema>
>

export type CwdChangedHookInput = z.infer<
  ReturnType<typeof CwdChangedHookInputSchema>
>

export type FileChangedHookInput = z.infer<
  ReturnType<typeof FileChangedHookInputSchema>
>

// The canonical PermissionUpdate lives in types/permissions.ts. Its hand-written
// shape (notably `mode` required on setMode) is what consumers rely on; the
// schema-inferred variant marks `mode` optional via z.lazy, so re-export the
// canonical type here.
export type { PermissionUpdate }

// Base hook types are schema-derived too: the hand-written placeholders in
// coreTypes.generated.ts used a loose index signature and an out-of-date
// `decision` union. coreTypes.ts re-exports these names explicitly so they
// take precedence over the generated star export.

export type HookInput = z.infer<ReturnType<typeof HookInputSchema>>

export type SyncHookJSONOutput = z.infer<
  ReturnType<typeof SyncHookJSONOutputSchema>
>

export type AsyncHookJSONOutput = z.infer<
  ReturnType<typeof AsyncHookJSONOutputSchema>
>

export type HookJSONOutput = z.infer<ReturnType<typeof HookJSONOutputSchema>>

