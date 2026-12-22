import { useContext, useEffect, useRef, useSyncExternalStore } from 'react'
import {
  isProgramStatusSupported,
  subscribeProgramStatusSupport,
} from '../terminal.js'
import { OSC, osc, wrapForMultiplexer } from '../termio/osc.js'
import {
  formatProgramStatusReport,
  type ProgramStatusInput,
  type ProgramStatusKind,
} from '../termio/programStatus.js'
import { TerminalWriteContext } from '../useTerminalNotification.js'

/**
 * Session-level state used to derive one OSC 7501 Program Status report.
 * Kept plain/serializable so it can be unit-tested without rendering Ink.
 */
export type ProgramStatusSessionState = {
  /** A query/turn is actively running or streaming. */
  isLoading: boolean
  /**
   * Pending tool-permission confirmation (first entry in the REPL's
   * toolUseConfirmQueue). Question-style tools map to blocked:question.
   */
  permissionPrompt?: { toolName?: string } | null
  /** An interactive question / hook prompt / elicitation is waiting. */
  questionPrompt?: boolean
  /** Sandbox / worker network-permission prompt is waiting. */
  sandboxPermissionPrompt?: boolean
  /** REPL's focusedInputDialog value (used as a fallback classification). */
  focusedDialog?: string
  /** A turn finished and the user has not interacted since. */
  hasUnseenResult?: boolean
  /** Short summary for the most recent failed turn. */
  errorMessage?: string
  /** Optional msg/title overrides. */
  msg?: string
  title?: string
}

const QUESTION_TOOL_NAMES = new Set([
  'AskUserQuestion',
  'ExitPlanMode',
  'EnterPlanMode',
])

function toolKindForName(toolName: string | undefined): ProgramStatusKind {
  // Interactive question-style tools ask the user for input rather than
  // granting permission to execute a tool.
  if (toolName !== undefined && QUESTION_TOOL_NAMES.has(toolName)) {
    return 'question'
  }
  return 'permission'
}

function questionBlocked(state: ProgramStatusSessionState): ProgramStatusInput {
  return {
    state: 'blocked',
    kind: 'question',
    msg: state.msg ?? 'Input needed',
    title: state.title,
  }
}

function permissionBlocked(
  state: ProgramStatusSessionState,
): ProgramStatusInput {
  return {
    state: 'blocked',
    kind: 'permission',
    msg:
      state.msg ??
      (state.permissionPrompt?.toolName
        ? `Approval needed: ${state.permissionPrompt.toolName}`
        : 'Approval needed'),
    title: state.title,
  }
}

/**
 * Pure mapping from REPL session state to an OSC 7501 report. Returns
 * `null` when there is no active report to emit (steady idle/dismissed).
 *
 * Precedence:
 * 1. Blocking/approval dialogs (permission/question), even while a query is
 *    active — the turn is paused waiting for the user.
 * 2. Active query/stream → working.
 * 3. API error result.
 * 4. Completed but unseen turn → done.
 * 5. Otherwise null (the sender emits idle only when leaving a non-idle
 *    report, so steady-state renders stay quiet).
 */
export function deriveProgramStatus(
  state: ProgramStatusSessionState,
): ProgramStatusInput | null {
  const dialog = state.focusedDialog
  const toolKind = toolKindForName(state.permissionPrompt?.toolName)

  // Focused dialog takes precedence over suppressed/pending queues.
  if (dialog === 'tool-permission') {
    return toolKind === 'question' ? questionBlocked(state) : permissionBlocked(state)
  }
  if (
    dialog === 'prompt' ||
    dialog === 'elicitation' ||
    dialog === 'idle-return' ||
    dialog === 'message-selector'
  ) {
    return questionBlocked(state)
  }
  if (
    dialog === 'sandbox-permission' ||
    dialog === 'worker-sandbox-permission'
  ) {
    return permissionBlocked(state)
  }

  // Queues can be non-empty while the dialog is suppressed (user typing).
  if (state.permissionPrompt) {
    return toolKind === 'question' ? questionBlocked(state) : permissionBlocked(state)
  }
  if (state.questionPrompt) {
    return questionBlocked(state)
  }
  if (state.sandboxPermissionPrompt) {
    return permissionBlocked(state)
  }

  if (state.isLoading) {
    return {
      state: 'working',
      msg: state.msg,
      title: state.title,
    }
  }

  if (state.errorMessage) {
    return {
      state: 'error',
      msg: state.msg ?? state.errorMessage,
      title: state.title,
    }
  }

  if (state.hasUnseenResult) {
    return {
      state: 'done',
      msg: state.msg,
      title: state.title,
    }
  }

  return null
}

/**
 * Canonical wire payload for a session state; null means "no active report"
 * (idle).
 */
export function formatSessionStatusPayload(
  state: ProgramStatusSessionState,
): string | null {
  const derived = deriveProgramStatus(state)
  return derived === null ? null : formatProgramStatusReport(derived)
}

/** Full unwrapped OSC sequence for a session state (null → idle). */
export function formatSessionStatusSequence(
  state: ProgramStatusSessionState,
): string {
  const payload = formatSessionStatusPayload(state)
  if (payload !== null) {
    return osc(OSC.PROGRAM_STATUS, payload)
  }
  return osc(
    OSC.PROGRAM_STATUS,
    formatProgramStatusReport({ state: 'idle' }),
  )
}

const IDLE_PAYLOAD = formatProgramStatusReport({ state: 'idle' })
const CLEAR_PAYLOAD = formatProgramStatusReport({ state: 'clear' })

/** Stateful deduping sender for OSC 7501 reports. */
export class ProgramStatusReporter {
  private lastPayload: string | null = null
  private cleared = false

  constructor(private readonly writeRaw: (data: string) => void) {}

  /** Report a new session state. Identical payloads are not re-written. */
  report(state: ProgramStatusSessionState): void {
    const payload = formatSessionStatusPayload(state)
    if (payload === null) {
      // Only emit idle when transitioning away from a previous non-idle
      // report; staying idle writes nothing.
      if (this.lastPayload !== null && this.lastPayload !== IDLE_PAYLOAD) {
        this.writeRaw(wrapForMultiplexer(osc(OSC.PROGRAM_STATUS, IDLE_PAYLOAD)))
        this.lastPayload = IDLE_PAYLOAD
      }
      return
    }
    if (payload === this.lastPayload) {
      return
    }
    this.writeRaw(wrapForMultiplexer(osc(OSC.PROGRAM_STATUS, payload)))
    this.lastPayload = payload
    this.cleared = false
  }

  /** Send `state=clear` once on unmount/exit. */
  clear(): void {
    if (this.cleared) {
      return
    }
    this.cleared = true
    this.lastPayload = null
    this.writeRaw(
      wrapForMultiplexer(osc(OSC.PROGRAM_STATUS, CLEAR_PAYLOAD)),
    )
  }
}

/**
 * React hook that derives and writes OSC 7501 program status reports.
 * Respects `isProgramStatusSupported()` and silently no-ops outside
 * `TerminalWriteProvider` / when the terminal did not answer the probe.
 * Sends `state=clear` on unmount.
 */
export function useProgramStatus(state: ProgramStatusSessionState): void {
  const writeRaw = useContext(TerminalWriteContext)
  // Subscribe to the async probe result so a status that arrived before the
  // terminal answered the query is reported as soon as support is known.
  const supported = useSyncExternalStore(
    subscribeProgramStatusSupport,
    isProgramStatusSupported,
    isProgramStatusSupported,
  )
  const reporterRef = useRef<ProgramStatusReporter | null>(null)
  const reportedRef = useRef(false)

  const {
    isLoading,
    permissionPrompt,
    questionPrompt,
    sandboxPermissionPrompt,
    focusedDialog,
    hasUnseenResult,
    errorMessage,
    msg,
    title,
  } = state
  const permissionToolName = permissionPrompt?.toolName

  useEffect(() => {
    if (!writeRaw || !supported) {
      return
    }
    if (!reporterRef.current) {
      reporterRef.current = new ProgramStatusReporter(writeRaw)
    }
    reporterRef.current.report({
      isLoading,
      permissionPrompt: permissionToolName
        ? { toolName: permissionToolName }
        : permissionPrompt
          ? {}
          : null,
      questionPrompt,
      sandboxPermissionPrompt,
      focusedDialog,
      hasUnseenResult,
      errorMessage,
      msg,
      title,
    })
    reportedRef.current = true
  }, [
    writeRaw,
    supported,
    isLoading,
    permissionPrompt,
    permissionToolName,
    questionPrompt,
    sandboxPermissionPrompt,
    focusedDialog,
    hasUnseenResult,
    errorMessage,
    msg,
    title,
  ])

  useEffect(() => {
    return () => {
      if (reportedRef.current && isProgramStatusSupported()) {
        reporterRef.current?.clear()
      }
      reporterRef.current = null
      reportedRef.current = false
    }
  }, [])
}
