/**
 * Raw-command guards for PowerShell permission checks.
 *
 * The AST parser (parser.ts) launches pwsh; when pwsh is unavailable or the
 * command is too long it returns valid=false. Several security checks must
 * therefore be derivable from the raw command string alone so they cannot be
 * bypassed by parse failures or by parser/validation differentials.
 *
 * This module is intentionally dependency-free (pure string scanning) so it
 * can be imported by powershellPermissions, readOnlyValidation, modeValidation,
 * powershellSecurity, pathValidation and PowerShellTool.isReadOnly without
 * introducing import cycles.
 */

// Tokenizer dash characters PowerShell accepts as parameter prefixes:
// ASCII hyphen-minus, en dash, em dash, horizontal bar, plus "/" on Windows.
const DASH_CHARS = new Set(['-', '\u2013', '\u2014', '\u2015'])

function isDash(ch: string | undefined): boolean {
  return ch !== undefined && DASH_CHARS.has(ch)
}

/**
 * Result of scanning a raw PowerShell command for background-job usage.
 *
 * `background` is true when a trailing/infix `&` background operator is
 * present. `hasInvocationOperator` is true when the call operator `&` was
 * seen (at statement start / after a separator or `(` / `{`). The two are
 * mutually exclusive for a single `&`, but a command can contain both
 * (e.g. `& $job &`).
 */
export type BackgroundJobScan = {
  background: boolean
  hasInvocationOperator: boolean
}

/**
 * Scan raw PowerShell text for `&` background-job operators while ignoring
 * ampersands inside single/double-quoted strings, comments, and here-strings.
 *
 * PowerShell grammar (about_Operators):
 * - `&` at the start of a pipeline/statement (after start, `;`, `|`, `&&`,
 *   `||`, newline, `(`, `{`) is the call/invocation operator: `& cmd`.
 * - `&` at the END of a pipeline (after a command/argument, e.g.
 *   `Start-Sleep 10 &` or `cmd & next`?) is the background operator that
 *   spawns a child PowerShell process. `&&` is the pipeline chain operator,
 *   NOT a background job; both characters are skipped.
 * - `2>&1` / `*>&1` redirections contain `&` as well and must be ignored.
 *
 * We cannot rely on parser.ts `hasBackgroundJob` because parser.ts is not
 * part of the hardened files and older pwsh output lacks the field. The
 * lexical heuristic below errs toward detecting background usage (fail-safe:
 * an extra ask is safe, a missed background bypass is not).
 */
export function scanBackgroundJobOperators(command: string): BackgroundJobScan {
  let background = false
  let hasInvocationOperator = false

  // Tokenizes enough structure to find standalone `&`:
  // - single quotes: '' escapes a quote, no expansion
  // - double quotes: backtick escapes, "" escapes; nested $(...) is rare
  //   ball-of-mud; we still scan inside double quotes only for `$(`, but
  //   ampersands inside quotes are literal characters, never operators.
  // - comments: `#` to end of line when at token start; block comments <# #>
  // - here-strings @' ... '@ and @" ... "@
  type State =
    | 'normal'
    | 'single'
    | 'double'
    | 'blockComment'
    | 'lineComment'
    | 'hereSingle'
    | 'hereDouble'

  let state: State = 'normal'
  let hereQuote = ''
  // Tracks whether a `&` could begin a pipeline (start of statement/pipeline).
  let atPipelineStart = true
  // Tracks the most recent non-whitespace token char/kind for `2>&1` and
  // trailing-background heuristics.
  let lastNonWs = ''

  const n = command.length
  let i = 0
  while (i < n) {
    const ch = command[i]!
    const next = command[i + 1]

    switch (state) {
      case 'blockComment': {
        if (ch === '#' && next === '>') {
          state = 'normal'
          i += 2
        } else {
          i++
        }
        continue
      }
      case 'lineComment': {
        if (ch === '\n' || ch === '\r') {
          state = 'normal'
          atPipelineStart = true
        }
        i++
        continue
      }
      case 'hereSingle':
      case 'hereDouble': {
        if (
          ch === hereQuote &&
          next === '@' &&
          (command[i + 2] === '\n' ||
            command[i + 2] === '\r' ||
            command[i + 2] === undefined)
        ) {
          state = 'normal'
          i += 2
          // Consume the rest of the terminator line (PowerShell requires the
          // terminator at line start; we're lenient and skip to newline).
          while (i < n && command[i] !== '\n' && command[i] !== '\r') i++
          atPipelineStart = true
        } else {
          i++
        }
        continue
      }
      case 'single': {
        if (ch === "'") {
          if (next === "'") {
            i += 2
            continue
          }
          state = 'normal'
        }
        i++
        continue
      }
      case 'double': {
        if (ch === '`') {
          i += 2
          continue
        }
        if (ch === '"') {
          if (next === '"') {
            i += 2
            continue
          }
          state = 'normal'
          i++
          continue
        }
        i++
        continue
      }
      case 'normal':
        break
    }

    // Normal state.
    if (ch === '<' && next === '#') {
      state = 'blockComment'
      i += 2
      continue
    }
    if (ch === '#') {
      // A `#` starts a line comment at a token boundary (start of input,
      // after whitespace, or after a statement/group separator). Check the
      // actual preceding character rather than the last non-whitespace char,
      // otherwise `Get-ChildItem # comment &` is misread as a background job.
      const prev = i > 0 ? command[i - 1] : undefined
      if (
        atPipelineStart ||
        prev === undefined ||
        /\s/.test(prev) ||
        /[;|({]/.test(prev)
      ) {
        state = 'lineComment'
        i++
        continue
      }
    }
    // Here-strings: @' or @" must be at end of line / token boundary.
    if (ch === '@' && (next === "'" || next === '"')) {
      // Verify terminator after the quote: newline (optionally CRLF).
      const after = command[i + 2]
      if (after === '\n' || after === '\r' || after === undefined) {
        hereQuote = next
        state = next === "'" ? 'hereSingle' : 'hereDouble'
        i += 2
        if (i < n && command[i] === '\r') i++
        if (i < n && command[i] === '\n') i++
        atPipelineStart = true
        lastNonWs = '\n'
        continue
      }
    }
    if (ch === "'") {
      state = 'single'
      i++
      continue
    }
    if (ch === '"') {
      state = 'double'
      i++
      continue
    }

    // Redirections `2>&1`, `*>&1`, `>&1`: skip the entire redirection so the
    // `&` is not mistaken for an operator. Detect by looking back: the prior
    // non-ws char is `>` and before that is a stream selector/number/`*`.
    if (ch === '>' && next === '&') {
      i += 2
      if (i < n && command[i] === '1') i++
      lastNonWs = '1'
      atPipelineStart = false
      continue
    }
    if (ch === '&' && next === '&') {
      // `&&` pipeline chain operator.
      i += 2
      atPipelineStart = true
      lastNonWs = '&'
      continue
    }
    if (ch === '&') {
      // Call operator if at pipeline start; otherwise background job.
      if (atPipelineStart) {
        hasInvocationOperator = true
        atPipelineStart = false
      } else {
        background = true
        atPipelineStart = true
      }
      i++
      lastNonWs = '&'
      continue
    }

    if (ch === ';' || ch === '|' || ch === '\n' || ch === '\r') {
      atPipelineStart = true
      lastNonWs = ch
      i++
      continue
    }
    if (ch === '(' || ch === '{') {
      atPipelineStart = true
      lastNonWs = ch
      i++
      continue
    }
    if (ch === ')' || ch === '}') {
      // Closing group ends a pipeline element; a following `&` is background.
      atPipelineStart = false
      lastNonWs = ch
      i++
      continue
    }
    if (/\s/.test(ch)) {
      // Whitespace does not end a pipeline by itself; keep atPipelineStart.
      i++
      continue
    }
    atPipelineStart = false
    lastNonWs = ch
    i++
  }

  return { background, hasInvocationOperator }
}

/**
 * True when the command contains a PowerShell background-job operator (`&`).
 */
export function hasBackgroundJobOperator(command: string): boolean {
  return scanBackgroundJobOperators(command).background
}

// Value-accepting preference parameters that trigger the debugger when set
// to Break. Long names and the official short aliases.
const ACTION_PREFERENCE_PARAMS = new Set([
  '-erroraction',
  '-ea',
  '-warningaction',
  '-wa',
  '-informationaction',
  '-infa',
  '-progressaction',
  '-proga',
])

/**
 * Returns true when a raw PowerShell command contains an
 * `-ErrorAction Break` (or equivalent action-preference parameter set to
 * `Break`). PowerShell enters the debugger and hangs when a non-terminating
 * error occurs under `Break`, so permission checks must never auto-allow it.
 *
 * Handles:
 * - ASCII and Unicode dashes accepted by PowerShell's tokenizer
 * - Parameter name abbreviations (`-ErrorA`, `-Ea` etc. match by prefix,
 *   minimum 2 chars after the dash, mirroring PowerShell's unambiguous
 *   prefix resolution)
 * - Colon-bound form (`-ErrorAction:Break`)
 * - Single/double quoted value (`-ErrorAction 'Break'`)
 * - Case-insensitivity
 * - Comments and quoted strings are ignored so `Get-Content x -ErrorAction
 *   SilentlyContinue` does not false-positive on the word `Break` in a
 *   filename, while `Get-Item x -ErrorAction Break` is caught.
 */
export function hasErrorActionBreak(command: string): boolean {
  const tokens = tokenizeRawPowerShell(command)
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i]!
    if (tok.kind === 'string' || tok.kind === 'comment') continue
    if (!isDash(tok.text[0])) continue

    let name = tok.text.slice(1)
    let boundValue: string | undefined
    const colon = name.indexOf(':')
    if (colon > 0) {
      boundValue = name.slice(colon + 1)
      name = name.slice(0, colon)
    }
    const paramLower = '-' + name.toLowerCase()
    if (!isActionPreferenceParam(paramLower)) continue

    let value = boundValue
    if (value === undefined || value === '') {
      // Look at the next non-comment token for the value. Handles both
      // `-ErrorAction Break` and colon-bound `-ErrorAction:'Break'` (where the
      // tokenizer splits the trailing quoted value off the parameter token).
      let j = i + 1
      while (j < tokens.length && tokens[j]!.kind === 'comment') j++
      const nextTok = tokens[j]
      if (!nextTok) continue
      // A separator means the parameter has no bound value (an error), not Break.
      if (nextTok.kind === 'operator') continue
      value = nextTok.text
    }
    const cleaned = value.trim().replace(/^['"]|['"]$/g, '').toLowerCase()
    if (cleaned === 'break') return true
  }
  return false
}

// ActionPreference values that never invoke the debugger. Upstream 2.1.90
// rejects any explicit action-preference value outside this allowlist so
// `-ErrorAction Break` (and other interactive values) cannot hang the tool.
const SAFE_ACTION_PREFERENCES = new Set([
  'silentlycontinue',
  '0',
  'stop',
  '1',
  'continue',
  '2',
  'ignore',
  '4',
])

/**
 * Checks parsed command arguments for a dangerous explicit action-preference
 * value (`-ErrorAction Break`, `-WarningAction Inquire`, colon-bound forms,
 * Unicode dashes, abbreviations). Mirrors upstream `Oaz(q.args)`.
 */
export function hasUnsafeActionPreferenceArgs(args: readonly string[]): boolean {
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!
    if (!isDash(arg[0])) continue
    const normalized = '-' + arg.slice(1)
    const colonIdx = normalized.indexOf(':', 1)
    const paramLower = (
      colonIdx > 0 ? normalized.slice(0, colonIdx) : normalized
    ).toLowerCase()
    if (!isActionPreferenceParam(paramLower)) continue
    const value =
      colonIdx > 0 ? normalized.slice(colonIdx + 1) : (args[i + 1] ?? '')
    const cleaned = value.trim().replace(/^['"]|['"]$/g, '').toLowerCase()
    if (cleaned.length > 0 && !SAFE_ACTION_PREFERENCES.has(cleaned)) {
      return true
    }
  }
  return false
}

type RawTokenKind = 'word' | 'parameter' | 'string' | 'comment' | 'operator'

type RawToken = {
  kind: RawTokenKind
  text: string
}

function isActionPreferenceParam(paramLower: string): boolean {
  if (ACTION_PREFERENCE_PARAMS.has(paramLower)) return true
  // PowerShell allows unambiguous prefixes of parameter names, down to 1
  // char after the dash for some aliases, but to stay conservative we match
  // any prefix of a known name as long as it is at least long enough not to
  // collide with unrelated common params. Prefix matching is fail-safe here.
  for (const known of ACTION_PREFERENCE_PARAMS) {
    if (known.startsWith(paramLower) && paramLower.length >= 2) return true
  }
  return false
}

/**
 * Minimal raw tokenizer for PowerShell command text. Splits words while
 * preserving quoted strings as single tokens and dropping comments. Only
 * needs to be accurate enough for parameter/value detection.
 */
function tokenizeRawPowerShell(command: string): RawToken[] {
  const tokens: RawToken[] = []
  const n = command.length
  let i = 0
  let atTokenStart = true
  let current = ''
  let currentKind: RawTokenKind = 'word'

  const flush = (): void => {
    if (current.length > 0) {
      tokens.push({ kind: currentKind, text: current })
      current = ''
      currentKind = 'word'
    }
  }

  while (i < n) {
    const ch = command[i]!
    const next = command[i + 1]

    // Line comment: `#` at token start or preceded by whitespace/separator.
    if (
      ch === '#' &&
      (atTokenStart || /\s/.test(command[i - 1] ?? ''))
    ) {
      flush()
      let j = i + 1
      while (j < n && command[j] !== '\n' && command[j] !== '\r') j++
      tokens.push({ kind: 'comment', text: command.slice(i, j) })
      i = j
      atTokenStart = true
      continue
    }
    // Block comment <# ... #>
    if (ch === '<' && next === '#') {
      flush()
      let j = i + 2
      let depth = 1
      while (j < n && depth > 0) {
        if (command[j] === '<' && command[j + 1] === '#') {
          depth++
          j += 2
        } else if (command[j] === '#' && command[j + 1] === '>') {
          depth--
          j += 2
        } else {
          j++
        }
      }
      tokens.push({ kind: 'comment', text: command.slice(i, j) })
      i = j
      atTokenStart = true
      continue
    }
    // Single-quoted string
    if (ch === "'") {
      flush()
      let j = i + 1
      let value = ''
      while (j < n) {
        if (command[j] === "'") {
          if (command[j + 1] === "'") {
            value += "'"
            j += 2
            continue
          }
          j++
          break
        }
        value += command[j]
        j++
      }
      tokens.push({ kind: 'string', text: value })
      i = j
      atTokenStart = true
      continue
    }
    // Double-quoted string
    if (ch === '"') {
      flush()
      let j = i + 1
      let value = ''
      while (j < n) {
        if (command[j] === '`' && j + 1 < n) {
          value += command[j + 1]
          j += 2
          continue
        }
        if (command[j] === '"') {
          if (command[j + 1] === '"') {
            value += '"'
            j += 2
            continue
          }
          j++
          break
        }
        value += command[j]
        j++
      }
      tokens.push({ kind: 'string', text: value })
      i = j
      atTokenStart = true
      continue
    }
    if (/\s/.test(ch)) {
      flush()
      i++
      atTokenStart = true
      continue
    }
    if (ch === ';' || ch === '|' || ch === '&' || ch === '(' || ch === ')') {
      flush()
      tokens.push({ kind: 'operator', text: ch })
      i++
      atTokenStart = true
      continue
    }
    // Accumulate word/parameter token.
    if (current.length === 0) {
      currentKind = isDash(ch) ? 'parameter' : 'word'
    }
    current += ch
    atTokenStart = false
    i++
  }
  flush()
  return tokens
}

/**
 * Sanitizes a raw PowerShell command for parse-failure fallback rule matching.
 * Mirrors the host-vendored upstream fallback:
 * - strip block comments <# ... #>
 * - collapse backtick line continuations
 * - strip escape backticks
 * - split on statement/grouping separators (`; | nl cr { } ( ) &`)
 *
 * Returns trimmed non-empty fragments.
 */
export function splitRawCommandFragments(command: string): string[] {
  const withoutComments = command
    .replace(/<#[\s\S]*?#>/g, ' ')
    .replace(/`[\r\n]+\s*/g, '')
    .replace(/`/g, '')
  return withoutComments
    .split(/[;|\n\r{}()&]+/)
    .map(f => f.trim())
    .filter(f => f.length > 0)
}

/**
 * Extracts candidate command fragments from a raw fragment for parse-failed
 * deny-rule scanning. For each whitespace token position, returns the
 * remaining tokens starting at that position (with surrounding quotes
 * stripped from the first token). This lets the caller match prefix deny
 * rules against every command-shaped token sequence, not only the first
 * normalized token — matching upstream behavior for compound/assignment
 * fragments without an AST.
 */
export function rawFragmentTokenSuffixes(fragment: string): string[] {
  const tokens = fragment
    .trim()
    .split(/\s+/)
    .filter(Boolean)
  const suffixes: string[] = []
  for (let i = 0; i < tokens.length; i++) {
    const first = tokens[i]!.replace(/^['"]|['"]$/g, '')
    if (!first) continue
    const rest = tokens.slice(i + 1)
    suffixes.push([first, ...rest].join(' '))
  }
  return suffixes
}

/**
 * Returns the first token of a raw fragment with surrounding quotes stripped.
 */
export function firstRawToken(fragment: string): string {
  const raw = fragment.trim().split(/\s+/)[0] ?? ''
  return raw.replace(/^['"]|['"]$/g, '')
}

/**
 * Strips invocation-operator (`&`) and dot-source (`.`) prefixes from a raw
 * fragment. Used for parse-failed deny-rule normalization where the AST
 * invocation node is unavailable.
 */
export function stripInvocationPrefix(fragment: string): string {
  return fragment.trim().replace(/^[&.]\s+/, '')
}
