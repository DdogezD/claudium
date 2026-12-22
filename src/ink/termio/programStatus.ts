/**
 * OSC 7501 Program Status Protocol (rev 0.3).
 *
 * Report:   OSC 7501 ; key=value:key=value... ST
 * Query:    OSC 7501 ; ? ST
 * Clear:    OSC 7501 ; state=clear ST  (or state=clear:id=<task-id>)
 *
 * Fields are colon-separated `key=value` pairs; keys are lowercase letters,
 * values use the Base64/URL-safe alphabet `[A-Za-z0-9_.,+/=-]*`.
 * Every report replaces the previous one. `msg` / `title` are UTF-8 text,
 * Base64-encoded so arbitrary text can be carried without breaking the pair
 * syntax or emitting control characters into the terminal stream.
 */

import { Buffer } from 'buffer'
import { OSC, osc } from './osc.js'

/** Stable application name reported in every status record. */
export const PROGRAM_STATUS_APP = 'claudium'

export type ProgramStatusState =
  | 'idle'
  | 'working'
  | 'done'
  | 'blocked'
  | 'error'
  | 'clear'

export type ProgramStatusKind = 'permission' | 'question' | 'auth'

export type ProgramStatusInput = {
  state: ProgramStatusState
  /** Optional task id for multi-task reporting / per-id clear. */
  id?: string
  /** Required for `state=blocked` (defaults to `question` when omitted). */
  kind?: ProgramStatusKind
  /** Progress percentage (0..100, rounded, clamped). Working/blocked only. */
  progress?: number
  /** Short human-readable status text (Base64 UTF-8 in wire format). */
  msg?: string
  /** Optional title (Base64 UTF-8 in wire format). */
  title?: string
}

/** Maximum raw text length (in Unicode code points) before Base64 encoding. */
export const PROGRAM_STATUS_TEXT_MAX_LENGTH = 200

/**
 * Strip control characters (C0, DEL, C1) and normalize newlines/tabs to
 * spaces, then trim. Prevents arbitrary content from injecting terminal
 * escapes once decoded by the host terminal.
 */
function sanitizeText(text: string): string {
  return text
    // eslint-disable-next-line no-control-regex
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/g, '')
    .replace(/[\r\n\t]/g, ' ')
    .trim()
}

/**
 * Truncate by code points so surrogate pairs (emoji) are never split.
 * Does not append an ellipsis.
 */
function truncateText(text: string): string {
  const chars = Array.from(text)
  if (chars.length <= PROGRAM_STATUS_TEXT_MAX_LENGTH) {
    return text
  }
  return chars.slice(0, PROGRAM_STATUS_TEXT_MAX_LENGTH).join('')
}

/** Encode text as Base64 UTF-8. Returns undefined for empty content. */
function encodeTextField(text: string | undefined): string | undefined {
  if (text === undefined) {
    return undefined
  }
  const san = sanitizeText(text)
  if (san.length === 0) {
    return undefined
  }
  return Buffer.from(truncateText(san), 'utf8').toString('base64')
}

const VALID_KINDS = new Set<ProgramStatusKind>([
  'permission',
  'question',
  'auth',
])

const VALID_STATES = new Set<ProgramStatusState>([
  'idle',
  'working',
  'done',
  'blocked',
  'error',
  'clear',
])

/** Sanitize an id: the wire format only permits `[A-Za-z0-9_.,+/=-]*`. */
function normalizeId(id: string | undefined): string | undefined {
  if (!id) {
    return undefined
  }
  const cleaned = id.replace(/[^A-Za-z0-9_.,+/=-]/g, '')
  return cleaned.length > 0 ? cleaned : undefined
}

/**
 * Format the bare OSC 7501 payload (no OSC prefix / terminator) for testing.
 *
 * Clear reports carry only `state=clear` plus an optional `id` — no `app`.
 * Blocked reports always include `kind` (validated; defaults to `question`
 * if omitted). `progress` is only emitted for working/blocked and is rounded
 * + clamped to 0..100.
 */
export function formatProgramStatusReport(input: ProgramStatusInput): string {
  const state = input.state
  if (!VALID_STATES.has(state)) {
    throw new Error(`Invalid program status state: ${String(state)}`)
  }

  if (state === 'clear') {
    const pairs = ['state=clear']
    const id = normalizeId(input.id)
    if (id) {
      pairs.push(`id=${id}`)
    }
    return pairs.join(':')
  }

  const pairs = [`state=${state}`, `app=${PROGRAM_STATUS_APP}`]

  const id = normalizeId(input.id)
  if (id) {
    pairs.push(`id=${id}`)
  }

  if (state === 'blocked') {
    // Blocked always carries a kind. Unknown/omitted kind falls back to
    // `question` so the report remains spec-valid.
    const kind =
      input.kind !== undefined && VALID_KINDS.has(input.kind)
        ? input.kind
        : 'question'
    pairs.push(`kind=${kind}`)
  }

  if (
    (state === 'working' || state === 'blocked') &&
    input.progress !== undefined &&
    Number.isFinite(input.progress)
  ) {
    const progress = Math.max(
      0,
      Math.min(100, Math.round(input.progress)),
    )
    pairs.push(`progress=${progress}`)
  }

  const title = encodeTextField(input.title)
  if (title) {
    pairs.push(`title=${title}`)
  }

  const msg = encodeTextField(input.msg)
  if (msg) {
    pairs.push(`msg=${msg}`)
  }

  return pairs.join(':')
}

/**
 * Build the full OSC 7501 sequence (with OSC prefix and terminator) ready to
 * write to the terminal. Callers wrap with `wrapForMultiplexer()` as needed.
 */
export function formatProgramStatus(input: ProgramStatusInput): string {
  return osc(OSC.PROGRAM_STATUS, formatProgramStatusReport(input))
}

/** Build a full OSC 7501 clear sequence, optionally for a single task id. */
export function formatProgramStatusClear(id?: string): string {
  return formatProgramStatus({ state: 'clear', ...(id ? { id } : {}) })
}

/** Parsed remote report from an inbound OSC 7501 sequence. */
export type ProgramStatusFieldValue = {
  raw: string
  /** Present for `msg` / `title` fields; undefined when decoded text empty. */
  decoded?: string
}

/** Decoded fields from an inbound OSC 7501 payload. */
export type ParsedProgramStatus = {
  /** True when the payload is the capability query `?`. */
  isQuery: boolean
  state?: string
  app?: string
  id?: string
  kind?: string
  progress?: number
  title?: string
  msg?: string
}

/** Decode a Base64 UTF-8 field; returns undefined when invalid/empty. */
function decodeTextField(value: string): string | undefined {
  if (!value) {
    return undefined
  }
  try {
    const text = Buffer.from(value, 'base64').toString('utf8')
    return text.length > 0 ? text : undefined
  } catch {
    return undefined
  }
}

/**
 * Parse an inbound OSC 7501 payload (`state=idle:app=...` or `?`).
 * Unknown fields are ignored. Invalid Base64 text fields are omitted.
 */
export function parseProgramStatusData(data: string): ParsedProgramStatus {
  const trimmed = data.trim()
  if (trimmed === '?') {
    return { isQuery: true }
  }

  const parsed: ParsedProgramStatus = { isQuery: false }

  for (const pair of trimmed.split(':')) {
    const eq = pair.indexOf('=')
    if (eq < 0) {
      continue
    }
    const key = pair.slice(0, eq)
    const value = pair.slice(eq + 1)
    switch (key) {
      case 'state':
        parsed.state = value
        break
      case 'app':
        parsed.app = value
        break
      case 'id':
        parsed.id = value
        break
      case 'kind':
        parsed.kind = value
        break
      case 'progress': {
        const n = Number(value)
        if (Number.isFinite(n)) {
          parsed.progress = Math.max(0, Math.min(100, Math.round(n)))
        }
        break
      }
      case 'title': {
        const decoded = decodeTextField(value)
        if (decoded !== undefined) {
          parsed.title = decoded
        }
        break
      }
      case 'msg': {
        const decoded = decodeTextField(value)
        if (decoded !== undefined) {
          parsed.msg = decoded
        }
        break
      }
    }
  }

  return parsed
}
