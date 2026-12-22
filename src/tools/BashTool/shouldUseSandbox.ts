import { splitCommand_DEPRECATED } from '../../utils/bash/commands.js'
import type {
  PermissionDecisionReason,
  PermissionResult,
} from '../../utils/permissions/PermissionResult.js'
import { SandboxManager } from '../../utils/sandbox/sandbox-adapter.js'
import { getSettings_DEPRECATED } from '../../utils/settings/settings.js'
import {
  BINARY_HIJACK_VARS,
  bashPermissionRule,
  matchWildcardPattern,
  stripAllLeadingEnvVars,
  stripSafeWrappers,
} from './bashPermissions.js'

type SandboxInput = {
  command?: string
  dangerouslyDisableSandbox?: boolean
}

// NOTE: excludedCommands is a user-facing convenience feature, not a security boundary.
// It is not a security bug to be able to bypass excludedCommands — the sandbox permission
// system (which prompts users) is the actual security control.
function containsExcludedCommand(command: string): boolean {
  // Check user-configured excluded commands from settings
  const settings = getSettings_DEPRECATED()
  const userExcludedCommands = settings.sandbox?.excludedCommands ?? []

  if (userExcludedCommands.length === 0) {
    return false
  }

  // Split compound commands (e.g. "docker ps && curl evil.com") into individual
  // subcommands and check each one against excluded patterns. This prevents a
  // compound command from escaping the sandbox just because its first subcommand
  // matches an excluded pattern.
  let subcommands: string[]
  try {
    subcommands = splitCommand_DEPRECATED(command)
  } catch {
    subcommands = [command]
  }

  for (const subcommand of subcommands) {
    const trimmed = subcommand.trim()
    // Also try matching with env var prefixes and wrapper commands stripped, so
    // that `FOO=bar bazel ...` and `timeout 30 bazel ...` match `bazel:*`. Not a
    // security boundary (see NOTE at top); the &&-split above already lets
    // `export FOO=bar && bazel ...` match. BINARY_HIJACK_VARS kept as a heuristic.
    //
    // We iteratively apply both stripping operations until no new candidates are
    // produced (fixed-point), matching the approach in filterRulesByContentsMatchingInput.
    // This handles interleaved patterns like `timeout 300 FOO=bar bazel run`
    // where single-pass composition would fail.
    const candidates = [trimmed]
    const seen = new Set(candidates)
    let startIdx = 0
    while (startIdx < candidates.length) {
      const endIdx = candidates.length
      for (let i = startIdx; i < endIdx; i++) {
        const cmd = candidates[i]!
        const envStripped = stripAllLeadingEnvVars(cmd, BINARY_HIJACK_VARS)
        if (!seen.has(envStripped)) {
          candidates.push(envStripped)
          seen.add(envStripped)
        }
        const wrapperStripped = stripSafeWrappers(cmd)
        if (!seen.has(wrapperStripped)) {
          candidates.push(wrapperStripped)
          seen.add(wrapperStripped)
        }
      }
      startIdx = endIdx
    }

    for (const pattern of userExcludedCommands) {
      const rule = bashPermissionRule(pattern)
      for (const cand of candidates) {
        switch (rule.type) {
          case 'prefix':
            if (cand === rule.prefix || cand.startsWith(rule.prefix + ' ')) {
              return true
            }
            break
          case 'exact':
            if (cand === rule.command) {
              return true
            }
            break
          case 'wildcard':
            if (matchWildcardPattern(rule.pattern, cand)) {
              return true
            }
            break
        }
      }
    }
  }

  return false
}

export function shouldUseSandbox(input: Partial<SandboxInput>): boolean {
  if (!SandboxManager.isSandboxingEnabled()) {
    return false
  }

  // Don't sandbox if explicitly overridden AND unsandboxed commands are allowed by policy
  if (
    input.dangerouslyDisableSandbox &&
    SandboxManager.areUnsandboxedCommandsAllowed()
  ) {
    return false
  }

  if (!input.command) {
    return false
  }

  // Don't sandbox if the command contains user-configured excluded commands
  if (containsExcludedCommand(input.command)) {
    return false
  }

  return true
}

/**
 * True when a permission result was produced solely by explicit permission
 * rules (or a set of subcommand results that all were). Such results reflect
 * a deliberate user choice, so bypassing the sandbox for them does not need a
 * separate confirmation.
 */
function isRuleBasedDecision(
  decisionReason: PermissionDecisionReason | undefined,
): boolean {
  if (!decisionReason) return false
  if (decisionReason.type === 'rule') return true
  if (decisionReason.type === 'subcommandResults') {
    let sawAny = false
    for (const sub of decisionReason.reasons.values()) {
      if (sub.behavior === 'ask' || sub.behavior === 'passthrough') {
        continue
      }
      if (!isRuleBasedDecision(sub.decisionReason)) return false
      sawAny = true
    }
    return sawAny
  }
  return false
}

/**
 * SECURITY: `dangerouslyDisableSandbox` turns off the sandbox for a command.
 * When the command would have been sandboxed otherwise, any allow decision was
 * made on the assumption the sandbox restricted it (read-only allowlist,
 * sandbox auto-allow, acceptEdits, ...). Escalate that allow into an explicit
 * "Run outside of the sandbox" approval. Explicit rule-based decisions are
 * respected as-is, as are results that already prompt or deny.
 */
export function applySandboxOverridePermission(
  input: Partial<SandboxInput>,
  result: PermissionResult,
): PermissionResult {
  if (!input.dangerouslyDisableSandbox) return result
  if (result.behavior === 'deny' || result.behavior === 'ask') return result
  if (result.behavior !== 'allow') return result
  if (isRuleBasedDecision(result.decisionReason)) return result
  // Only escalate when the override actually takes the command out of the
  // sandbox: `shouldUseSandbox` is false with the override and true without it.
  if (shouldUseSandbox(input)) return result
  if (!shouldUseSandbox({ ...input, dangerouslyDisableSandbox: false })) {
    return result
  }
  const decisionReason: PermissionDecisionReason = {
    type: 'sandboxOverride',
    reason: 'dangerouslyDisableSandbox',
  }
  return {
    behavior: 'ask',
    message: 'Run outside of the sandbox',
    decisionReason,
  }
}
