import chalk from 'chalk'
import * as React from 'react'
import type { CommandResultDisplay } from '../../commands.js'
import { KeyboardShortcutHint } from '../../components/design-system/KeyboardShortcutHint.js'
import { Spinner } from '../../components/Spinner.js'
import { Box, Text, useInput } from '../../ink.js'
import { COMMON_HELP_ARGS, COMMON_INFO_ARGS } from '../../constants/xml.js'

import { useAppState, useSetAppState } from '../../state/AppState.js'
import { useMainLoopModel } from '../../hooks/useMainLoopModel.js'
import type { LocalJSXCommandCall } from '../../types/command.js'
import { modelSupportsEffort, resolveAppliedEffort } from '../../utils/effort.js'
import {
  formatTokenCount,
  formatProfileSummary,
  getModelProfile,
  saveModelProfiles,
} from '../../utils/model/modelProfiles.js'
import { renderModelSetting } from '../../utils/model/model.js'
import { isModelAllowed } from '../../utils/model/modelAllowlist.js'
import { validateModel } from '../../utils/model/validateModel.js'
import { getInitialSettings } from '../../utils/settings/settings.js'

function ShowAllProfiles({
  onDone,
}: {
  onDone: (result?: string) => void
}): React.ReactNode {
  const override = useAppState(s => s.mainLoopModelForSession ?? s.mainLoopModel)
  const effortValue = useAppState(s => s.effortValue)
  const modelProfiles = useAppState(s => s.settings.modelProfiles) ?? {}
  const effectiveModel = useMainLoopModel()
  const modelLabel = renderModelSetting(effectiveModel)
  const effectiveEffort = modelSupportsEffort(effectiveModel)
    ? resolveAppliedEffort(effectiveModel, effortValue, { modelProfiles })
    : undefined
  const window = modelProfiles.main?.contextWindowTokens
  const mainParts = [
    effectiveModel && override === null ? `${modelLabel} (configured)` : modelLabel,
    window ? formatTokenCount(window) : 'auto',
    effectiveEffort ?? 'auto',
  ]

  const lines = [`${chalk.bold('Model')}:           ${mainParts.join(' · ')}`]
  lines.push(`${chalk.bold('Subagent model')}:  ${formatProfileSummary(modelProfiles.subagent ?? {}, 'subagent')}`)
  lines.push(`${chalk.bold('Advisor model')}:   ${formatProfileSummary(modelProfiles.advisor ?? {}, 'advisor')}`)
  lines.push('')
  lines.push(`Run ${chalk.bold('/model')} ${chalk.dim('[model] [context] [effort]')} to configure the main model. Run ${chalk.bold('/config')} to configure all models.`)
  onDone(lines.join('\n'))
  return null
}

/**
 * Parse /model args — supports "model [context] [effort]" in any order.
 * Context can be raw digits (200000), K-suffix (200K), or M-suffix (1M).
 * Effort is passed through verbatim — custom providers may accept
 * arbitrary effort names beyond the stock low/medium/high/max set.
 */
function parseModelArgs(raw: string): {
  model: string | null
  contextWindowTokens?: number
  reasoningEffort?: string
  error?: string
} {
  // Split on whitespace; tolerate multiple spaces
  const parts = raw.split(/\s+/).filter(Boolean)
  if (parts.length === 0 || parts[0] === 'default') {
    // null signals "delete the model field from the profile"
    return { model: null }
  }

  const model = parts[0]!
  let contextWindowTokens: number | undefined
  let reasoningEffort: string | undefined

  for (let i = 1; i < parts.length; i++) {
    const p = parts[i]!
    // Try parse as context: raw digits, or with K/M suffix
    const ctxMatch = /^(\d+)([kKmM]?)$/.exec(p)
    if (ctxMatch) {
      let num = parseInt(ctxMatch[1]!, 10)
      if (ctxMatch[2]!.toLowerCase() === 'k') num *= 1000
      else if (ctxMatch[2]!.toLowerCase() === 'm') num *= 1_000_000
      if (num < 1000) {
        return { model, error: `Context window too small: ${p}` }
      }
      contextWindowTokens = num
      continue
    }
    // Anything else is the effort value, passed through as typed.
    reasoningEffort = p
  }

  return { model, contextWindowTokens, reasoningEffort }
}

function SetModelAndClose({
  args,
  onDone,
}: {
  args: string
  onDone: (result?: string, options?: { display?: CommandResultDisplay }) => void
}): React.ReactNode {
  const setAppState = useSetAppState()
  const parsed = parseModelArgs(args)
  const pending = React.useRef<AbortController | null>(null)

  function cancel(message = 'Model switch cancelled.') {
    if (!pending.current) return
    pending.current.abort()
    pending.current = null
    onDone(message, { display: 'system' })
  }

  useInput((input, key) => {
    if (key.escape || (key.ctrl && input === 'c')) cancel()
  })

  React.useEffect(() => {
    const controller = new AbortController()
    async function apply(): Promise<void> {
      if (parsed.error) {
        onDone(parsed.error, { display: 'system' })
        return
      }

      const model = parsed.model

      if (model && !isModelAllowed(model)) {
        onDone(`Model '${model}' is not available. Your organization restricts model selection.`, {
          display: 'system',
        })
        return
      }

      if (model) {
        pending.current = controller
        const timeout = setTimeout(() => {
          cancel(`Validation of '${model}' timed out after 15s. Model unchanged.`)
        }, 15_000)
        controller.signal.addEventListener('abort', () => clearTimeout(timeout))
        try {
          const { valid, error } = await validateModel(model, controller.signal)
          if (controller.signal.aborted) return
          if (!valid) {
            onDone(error || `Model '${model}' not found`, { display: 'system' })
            return
          }
        } catch (error) {
          if (controller.signal.aborted) return
          onDone(`Failed to validate model: ${(error as Error).message}`, { display: 'system' })
          return
        } finally {
          clearTimeout(timeout)
          if (pending.current === controller) pending.current = null
        }
      }

      // /model default clears only the model; omitted effort and window stay put.
      const result = saveModelProfiles({
        main: model === null ? null : {
          model,
          ...(parsed.contextWindowTokens !== undefined && { contextWindowTokens: parsed.contextWindowTokens }),
          ...(parsed.reasoningEffort !== undefined && { reasoningEffort: parsed.reasoningEffort }),
        },
      })
      if (result.error) {
        onDone(`Failed to save settings: ${result.error.message}`, { display: 'system' })
        return
      }

      // Apply to current session.  Use null (not undefined) — AppState
      // model fields have type ModelSetting = string | null.
      setAppState(prev => ({
        ...prev,
        settings: getInitialSettings(),
        mainLoopModel: model ?? null,
        mainLoopModelForSession: null,
      }))

      // Build success message
      const profile = getModelProfile('main')
      const summary = formatProfileSummary(profile, 'main')
      onDone(`Set model to ${chalk.bold(summary)}`)
    }

    void apply()
    return () => {
      pending.current = null
      controller.abort()
    }
  }, [])

  if (!parsed.model || parsed.error) return null
  return (
    <Box gap={1} paddingY={1}>
      <Spinner />
      <Box flexShrink={1}>
        <Text wrap="truncate-end">Validating {parsed.model}…</Text>
      </Box>
      <KeyboardShortcutHint shortcut="esc" action="cancel" onClick={() => cancel()} />
    </Box>
  )
}

export const call: LocalJSXCommandCall = async (onDone, _context, args) => {
  args = args?.trim() || ''

  if (COMMON_HELP_ARGS.includes(args)) {
    onDone(
      'Run /model [model .e.g,my-model-id] [context .e.g,200000/200K] [effort .e.g,max] to configure the main model. Run /config to configure all models',
      { display: 'system' },
    )
    return
  }

  if (args && !COMMON_INFO_ARGS.includes(args)) {
    return <SetModelAndClose args={args} onDone={onDone} />
  }

  return <ShowAllProfiles onDone={onDone} />
}
