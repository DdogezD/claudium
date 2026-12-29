import { setUserMsgOptIn } from '../../bootstrap/state.js'
import type { AppState } from '../../state/AppStateStore.js'
import { EXTERNAL_PERMISSION_MODES, type ExternalPermissionMode } from '../../types/permissions.js'
import { saveGlobalConfig, type GlobalConfig } from '../../utils/config.js'
import {
  EDITOR_MODES,
  NOTIFICATION_CHANNELS,
  TEAMMATE_MODES,
} from '../../utils/configConstants.js'
import { isLegacyModelAlias } from '../../utils/model/aliases.js'
import { isModelAllowed } from '../../utils/model/modelAllowlist.js'
import { saveModelProfiles } from '../../utils/model/modelProfiles.js'
import {
  getInitialSettings,
  updateSettingsForSource,
} from '../../utils/settings/settings.js'
import type { SettingsJson } from '../../utils/settings/types.js'
import { clearCliTeammateModeOverride } from '../../utils/swarm/backends/teammateModeSnapshot.js'
import { THEME_SETTINGS, type ThemeSetting } from '../../utils/theme.js'

export type ConfigApplyContext = {
  setAppState?: (updater: (prev: AppState) => AppState) => void
}

type ConfigSettingKind = 'boolean' | 'string' | 'number' | 'enum' | 'model'
type ParsedConfigValue = boolean | string | number

type ConfigApplyOutcome = {
  output?: string
  error?: string
  theme?: ThemeSetting
}

type ConfigSettingDefinition = {
  key: string
  aliases?: readonly string[]
  kind: ConfigSettingKind
  description: string
  options?: readonly string[]
  apply: (
    value: ParsedConfigValue,
    context: ConfigApplyContext,
    enteredKey: string,
  ) => ConfigApplyOutcome
}

export type ConfigShorthandResult = {
  output: string
  hasError: boolean
  changedKeys: string[]
  themeChanges: ThemeSetting[]
}

function tokenizeConfigAssignments(input: string): {
  tokens: string[]
  error?: string
} {
  const tokens: string[] = []
  let current = ''
  let quote: '"' | "'" | null = null

  for (let i = 0; i < input.length; i++) {
    const char = input[i]!
    if (quote) {
      if (char === '\\' && i + 1 < input.length) {
        current += input[++i]
        continue
      }
      if (char === quote) {
        quote = null
        continue
      }
      current += char
      continue
    }
    if (char === '"' || char === "'") {
      quote = char
      continue
    }
    if (/\s/.test(char)) {
      if (current) {
        tokens.push(current)
        current = ''
      }
      continue
    }
    current += char
  }

  if (quote) {
    return { tokens: [], error: 'Unterminated quote in config arguments.' }
  }
  if (current) {
    tokens.push(current)
  }
  return { tokens }
}

function coerceValue(
  def: ConfigSettingDefinition,
  rawValue: string,
  enteredKey: string,
): { value?: ParsedConfigValue; error?: string } {
  switch (def.kind) {
    case 'boolean': {
      const normalized = rawValue.trim().toLowerCase()
      if (normalized === 'true') return { value: true }
      if (normalized === 'false') return { value: false }
      return {
        error: `${enteredKey} takes true or false, not "${rawValue}".`,
      }
    }
    case 'enum': {
      const options = def.options ?? []
      const matched = options.find(
        option => option.toLowerCase() === rawValue.trim().toLowerCase(),
      )
      if (matched !== undefined) return { value: matched }
      return {
        error: `${enteredKey} takes one of: ${options.join(', ')} (got "${rawValue}").`,
      }
    }
    case 'number': {
      const trimmed = rawValue.trim()
      if (!/^\d+$/.test(trimmed)) {
        return {
          error: `${enteredKey} takes a non-negative integer, not "${rawValue}".`,
        }
      }
      const parsed = Number(trimmed)
      if (!Number.isSafeInteger(parsed)) {
        return {
          error: `${enteredKey} takes a non-negative integer, not "${rawValue}".`,
        }
      }
      return { value: parsed }
    }
    case 'string': {
      const trimmed = rawValue.trim()
      if (!trimmed) {
        return { error: `${enteredKey} requires a value.` }
      }
      return { value: trimmed }
    }
    case 'model': {
      const trimmed = rawValue.trim()
      if (!trimmed) {
        return { error: `${enteredKey} requires a model ID or "default".` }
      }
      if (trimmed.toLowerCase() === 'default') {
        return { value: 'default' }
      }
      if (/\s/.test(trimmed)) {
        return {
          error: `${enteredKey} must be a single model ID without spaces.`,
        }
      }
      if (isLegacyModelAlias(trimmed)) {
        return {
          error: `${enteredKey} requires an explicit model ID; aliases like "sonnet", "opus", and "haiku" are not supported.`,
        }
      }
      if (!isModelAllowed(trimmed)) {
        return {
          error: `Model '${trimmed}' is not available. Your organization restricts model selection.`,
        }
      }
      return { value: trimmed }
    }
  }
}

function saveGlobalBoolean(field: keyof GlobalConfig, value: boolean): void {
  saveGlobalConfig(current => {
    if (current[field] === value) return current
    return { ...current, [field]: value } as GlobalConfig
  })
}

function saveGlobalValue(
  field: keyof GlobalConfig,
  value: unknown,
): void {
  saveGlobalConfig(current => {
    if (current[field] === value) return current
    return { ...current, [field]: value } as GlobalConfig
  })
}

function writeSettings(
  source: 'userSettings' | 'localSettings',
  settings: SettingsJson,
  enteredKey: string,
): string | undefined {
  const result = updateSettingsForSource(source, settings)
  if (result.error) {
    return `Couldn't save ${enteredKey}: ${result.error.message}`
  }
  return undefined
}

function syncSettingsState(
  context: ConfigApplyContext,
  extra?: (settings: SettingsJson) => Partial<AppState>,
): void {
  const settings = getInitialSettings()
  context.setAppState?.(prev => ({
    ...prev,
    settings,
    ...(extra ? extra(settings) : {}),
  }))
}

function applyBooleanGlobal(
  field: keyof GlobalConfig,
  options?: { syncVerbose?: boolean },
): ConfigSettingDefinition['apply'] {
  return (value, context, enteredKey) => {
    const boolValue = value as boolean
    saveGlobalBoolean(field, boolValue)
    if (options?.syncVerbose) {
      context.setAppState?.(prev =>
        prev.verbose === boolValue ? prev : { ...prev, verbose: boolValue },
      )
    }
    return { output: `Set ${enteredKey} to ${boolValue}` }
  }
}

function applySettingsBoolean(
  field: keyof SettingsJson,
  source: 'userSettings' | 'localSettings' = 'userSettings',
): ConfigSettingDefinition['apply'] {
  return (value, context, enteredKey) => {
    const boolValue = value as boolean
    const error = writeSettings(
      source,
      { [field]: boolValue } as SettingsJson,
      enteredKey,
    )
    if (error) return { error }
    syncSettingsState(context)
    return { output: `Set ${enteredKey} to ${boolValue}` }
  }
}

const SETTING_DEFINITIONS: readonly ConfigSettingDefinition[] = [
  {
    key: 'thinking',
    aliases: ['thinkingEnabled', 'alwaysThinkingEnabled'],
    kind: 'boolean',
    description: 'Enable or disable extended thinking',
    apply(value, context, enteredKey) {
      const boolValue = value as boolean
      const error = writeSettings(
        'userSettings',
        { alwaysThinkingEnabled: boolValue },
        enteredKey,
      )
      if (error) return { error }
      syncSettingsState(context, () => ({ thinkingEnabled: boolValue }))
      return { output: `Set ${enteredKey} to ${boolValue}` }
    },
  },
  {
    key: 'model',
    aliases: ['modelProfileMain', 'modelProfiles.main.model'],
    kind: 'model',
    description: 'Set the main model ID, or "default" to clear it',
    apply(value, context, enteredKey) {
      const modelValue = value as string
      if (modelValue === 'default') {
        const result = saveModelProfiles({ main: null })
        if (result.error) {
          return { error: `Couldn't save ${enteredKey}: ${result.error.message}` }
        }
        const settings = getInitialSettings()
        context.setAppState?.(prev => ({
          ...prev,
          settings,
          mainLoopModel: null,
          mainLoopModelForSession: null,
        }))
        return { output: `Set ${enteredKey} to default` }
      }
      const result = saveModelProfiles({ main: { model: modelValue } })
      if (result.error) {
        return { error: `Couldn't save ${enteredKey}: ${result.error.message}` }
      }
      const settings = getInitialSettings()
      context.setAppState?.(prev => ({
        ...prev,
        settings,
        mainLoopModel: modelValue,
        mainLoopModelForSession: null,
      }))
      return { output: `Set ${enteredKey} to ${modelValue}` }
    },
  },
  {
    key: 'theme',
    kind: 'enum',
    options: THEME_SETTINGS,
    description: 'Color theme for the UI',
    apply(value, _context, enteredKey) {
      const themeValue = value as ThemeSetting
      saveGlobalValue('theme', themeValue)
      return { output: `Set ${enteredKey} to ${themeValue}`, theme: themeValue }
    },
  },
  {
    key: 'verbose',
    kind: 'boolean',
    description: 'Show detailed debug output',
    apply: applyBooleanGlobal('verbose', { syncVerbose: true }),
  },
  {
    key: 'editorMode',
    kind: 'enum',
    options: EDITOR_MODES,
    description: 'Key binding mode',
    apply(value, _context, enteredKey) {
      const editorMode = value as GlobalConfig['editorMode']
      saveGlobalValue('editorMode', editorMode)
      return { output: `Set ${enteredKey} to ${value}` }
    },
  },
  {
    key: 'notifChannel',
    aliases: ['preferredNotifChannel'],
    kind: 'enum',
    options: NOTIFICATION_CHANNELS,
    description: 'Preferred notification channel',
    apply(value, _context, enteredKey) {
      saveGlobalValue(
        'preferredNotifChannel',
        value as GlobalConfig['preferredNotifChannel'],
      )
      return { output: `Set ${enteredKey} to ${value}` }
    },
  },
  {
    key: 'autoCompactEnabled',
    kind: 'boolean',
    description: 'Auto-compact when context is full',
    apply: applyBooleanGlobal('autoCompactEnabled'),
  },
  {
    key: 'fileCheckpointingEnabled',
    kind: 'boolean',
    description: 'Enable code rewind checkpoints',
    apply: applyBooleanGlobal('fileCheckpointingEnabled'),
  },
  {
    key: 'terminalProgressBarEnabled',
    kind: 'boolean',
    description: 'Show a progress bar in the terminal',
    apply: applyBooleanGlobal('terminalProgressBarEnabled'),
  },
  {
    key: 'showTurnDuration',
    kind: 'boolean',
    description: 'Show turn duration after responses',
    apply: applyBooleanGlobal('showTurnDuration'),
  },
  {
    key: 'respectGitignore',
    kind: 'boolean',
    description: 'Respect .gitignore files in the file picker',
    apply: applyBooleanGlobal('respectGitignore'),
  },
  {
    key: 'copyFullResponse',
    kind: 'boolean',
    description: 'Always copy the full response (skip /copy picker)',
    apply: applyBooleanGlobal('copyFullResponse'),
  },
  {
    key: 'copyOnSelect',
    kind: 'boolean',
    description: 'Copy selected text in fullscreen mode',
    apply: applyBooleanGlobal('copyOnSelect'),
  },
  {
    key: 'todoFeatureEnabled',
    kind: 'boolean',
    description: 'Enable todo tracking',
    apply: applyBooleanGlobal('todoFeatureEnabled'),
  },
  {
    key: 'teammateMode',
    kind: 'enum',
    options: TEAMMATE_MODES,
    description: 'How to spawn teammates',
    apply(value, _context, enteredKey) {
      const mode = value as (typeof TEAMMATE_MODES)[number]
      clearCliTeammateModeOverride(mode)
      saveGlobalValue('teammateMode', mode)
      return { output: `Set ${enteredKey} to ${mode}` }
    },
  },
  {
    key: 'spinnerTipsEnabled',
    kind: 'boolean',
    description: 'Show tips in the spinner',
    apply: applySettingsBoolean('spinnerTipsEnabled', 'localSettings'),
  },
  {
    key: 'prefersReducedMotion',
    kind: 'boolean',
    description: 'Reduce or disable animations',
    apply: applySettingsBoolean('prefersReducedMotion', 'localSettings'),
  },
  {
    key: 'autoMemoryEnabled',
    kind: 'boolean',
    description: 'Enable auto-memory for this project',
    apply: applySettingsBoolean('autoMemoryEnabled'),
  },
  {
    key: 'showThinkingSummaries',
    kind: 'boolean',
    description: 'Show thinking summaries in the transcript view',
    apply: applySettingsBoolean('showThinkingSummaries'),
  },
  {
    key: 'backgroundNetwork',
    kind: 'boolean',
    description:
      'Allow proactive background network requests (updates, marketplaces, model discovery)',
    apply: applySettingsBoolean('backgroundNetwork'),
  },
  {
    key: 'modelProfiles.advisor.enabled',
    kind: 'boolean',
    description: 'Enable or disable the Advisor tool',
    apply(value, context, enteredKey) {
      const boolValue = value as boolean
      const error = writeSettings(
        'userSettings',
        { modelProfiles: { advisor: { enabled: boolValue } } },
        enteredKey,
      )
      if (error) return { error }
      syncSettingsState(context)
      return { output: `Set ${enteredKey} to ${boolValue}` }
    },
  },
  {
    key: 'defaultPermissionMode',
    aliases: ['permissions.defaultMode'],
    kind: 'enum',
    options: EXTERNAL_PERMISSION_MODES,
    description: 'Default permission mode for tool usage',
    apply(value, context, enteredKey) {
      const mode = value as ExternalPermissionMode
      const error = writeSettings(
        'userSettings',
        { permissions: { defaultMode: mode } },
        enteredKey,
      )
      if (error) return { error }
      syncSettingsState(context)
      return { output: `Set ${enteredKey} to ${mode}` }
    },
  },
  {
    key: 'outputStyle',
    kind: 'string',
    description: 'Output style for assistant responses',
    apply(value, context, enteredKey) {
      const style = value as string
      const error = writeSettings(
        'localSettings',
        { outputStyle: style },
        enteredKey,
      )
      if (error) return { error }
      syncSettingsState(context)
      return { output: `Set ${enteredKey} to ${style}` }
    },
  },
  {
    key: 'advisorPreference',
    kind: 'enum',
    options: ['prefer', 'default', 'atUserDemand'],
    description: 'How proactively Claudium uses the Advisor tool',
    apply(value, context, enteredKey) {
      const preference = value as 'prefer' | 'default' | 'atUserDemand'
      const error = writeSettings(
        'userSettings',
        { advisorPreference: preference },
        enteredKey,
      )
      if (error) return { error }
      syncSettingsState(context)
      return { output: `Set ${enteredKey} to ${preference}` }
    },
  },
  {
    key: 'planModePreference',
    kind: 'enum',
    options: ['default', 'whenNeeded'],
    description: 'How Plan Mode is used',
    apply(value, context, enteredKey) {
      const preference = value as 'default' | 'whenNeeded'
      const error = writeSettings(
        'userSettings',
        { planModePreference: preference },
        enteredKey,
      )
      if (error) return { error }
      syncSettingsState(context)
      return { output: `Set ${enteredKey} to ${preference}` }
    },
  },
  {
    key: 'language',
    kind: 'string',
    description: 'Preferred language for assistant responses',
    apply(value, context, enteredKey) {
      const language = value as string
      const error = writeSettings(
        'userSettings',
        { language },
        enteredKey,
      )
      if (error) return { error }
      syncSettingsState(context)
      return { output: `Set ${enteredKey} to ${language}` }
    },
  },
  {
    key: 'cleanupPeriodDays',
    kind: 'number',
    description: 'Number of days to retain chat transcripts',
    apply(value, context, enteredKey) {
      const days = value as number
      const error = writeSettings(
        'userSettings',
        { cleanupPeriodDays: days },
        enteredKey,
      )
      if (error) return { error }
      syncSettingsState(context)
      return { output: `Set ${enteredKey} to ${days}` }
    },
  },
  {
    key: 'effortLevel',
    kind: 'enum',
    options: ['low', 'medium', 'high', 'max'],
    description: 'Reasoning effort level',
    apply(value, context, enteredKey) {
      const effort = value as 'low' | 'medium' | 'high' | 'max'
      const error = writeSettings(
        'userSettings',
        { effortLevel: effort },
        enteredKey,
      )
      if (error) return { error }
      syncSettingsState(context, () => ({ effortValue: effort }))
      return { output: `Set ${enteredKey} to ${effort}` }
    },
  },
  {
    key: 'defaultView',
    kind: 'enum',
    options: ['default', 'chat', 'transcript'],
    description: 'What is shown by default (chat, transcript, or default)',
    apply(value, context, enteredKey) {
      const selected = value as 'default' | 'chat' | 'transcript'
      const defaultView = selected === 'default' ? undefined : selected
      const error = writeSettings(
        'localSettings',
        { defaultView } as SettingsJson,
        enteredKey,
      )
      if (error) return { error }
      const nextBrief = defaultView === 'chat'
      syncSettingsState(context, () => ({ isBriefOnly: nextBrief }))
      setUserMsgOptIn(nextBrief)
      return { output: `Set ${enteredKey} to ${selected}` }
    },
  },
]

const SETTING_KEY_LOOKUP = new Map<string, ConfigSettingDefinition>()
for (const def of SETTING_DEFINITIONS) {
  SETTING_KEY_LOOKUP.set(def.key, def)
  for (const alias of def.aliases ?? []) {
    SETTING_KEY_LOOKUP.set(alias, def)
  }
}

export function getConfigShorthandHelp(): string {
  const lines = [
    'Usage: /config [key=value ...]',
    '       /config --help',
    '',
    'Set one or more settings directly without opening the config panel.',
    'Booleans accept true or false.',
    '',
    'Available keys:',
  ]
  const sorted = [...SETTING_DEFINITIONS].sort((a, b) =>
    a.key.localeCompare(b.key),
  )
  for (const def of sorted) {
    const names = [def.key, ...(def.aliases ?? [])].join(', ')
    let typeHint = ''
    if (def.kind === 'boolean') {
      typeHint = ' <true|false>'
    } else if (def.kind === 'enum') {
      typeHint = ` <${(def.options ?? []).join('|')}>`
    } else if (def.kind === 'number') {
      typeHint = ' <non-negative integer>'
    } else if (def.kind === 'model') {
      typeHint = ' <model-id|default>'
    } else {
      typeHint = ' <value>'
    }
    lines.push(`  ${names}${typeHint}`)
    lines.push(`      ${def.description}`)
  }
  lines.push('')
  lines.push('Examples:')
  lines.push('  /config verbose=true')
  lines.push('  /config theme=light thinking=false')
  lines.push('')
  lines.push('Run /config without arguments to open the settings panel.')
  return lines.join('\n')
}

export function getConfigShorthandUsage(): string {
  return 'Usage: /config [key=value ...]. Run /config --help to list available keys.'
}

export function getConfigShorthandKeyNames(): string[] {
  return SETTING_DEFINITIONS.map(def => def.key)
}

export function applyConfigShorthandArgs(
  rawArgs: string,
  context: ConfigApplyContext = {},
): ConfigShorthandResult {
  const { tokens, error } = tokenizeConfigAssignments(rawArgs)
  if (error) {
    return {
      output: error,
      hasError: true,
      changedKeys: [],
      themeChanges: [],
    }
  }
  if (tokens.length === 0) {
    return {
      output: getConfigShorthandUsage(),
      hasError: true,
      changedKeys: [],
      themeChanges: [],
    }
  }

  const errors: string[] = []
  const assignments: Array<{
    enteredKey: string
    def: ConfigSettingDefinition
    value: ParsedConfigValue
  }> = []

  for (const token of tokens) {
    const eqIndex = token.indexOf('=')
    if (eqIndex <= 0 || eqIndex === token.length - 1) {
      errors.push(`Expected key=value, got "${token}".`)
      continue
    }
    const key = token.slice(0, eqIndex).trim()
    const rawValue = token.slice(eqIndex + 1).trim()
    if (!key) {
      errors.push(`Expected key=value, got "${token}".`)
      continue
    }
    if (!rawValue) {
      errors.push(`Missing value for "${key}".`)
      continue
    }
    const def = SETTING_KEY_LOOKUP.get(key)
    if (!def) {
      errors.push(
        `"${key}" isn't a /config setting. Run /config --help to list available keys.`,
      )
      continue
    }
    const coerced = coerceValue(def, rawValue, key)
    if (coerced.error) {
      errors.push(coerced.error)
      continue
    }
    assignments.push({
      enteredKey: key,
      def,
      value: coerced.value!,
    })
  }

  // Validate every assignment before writing anything so unknown keys and
  // malformed values never leave a partially applied update.
  if (errors.length > 0) {
    return {
      output: errors.join('\n'),
      hasError: true,
      changedKeys: [],
      themeChanges: [],
    }
  }

  const outputs: string[] = []
  const themeChanges: ThemeSetting[] = []
  const changedKeys: string[] = []
  for (const assignment of assignments) {
    try {
      const outcome = assignment.def.apply(
        assignment.value,
        context,
        assignment.enteredKey,
      )
      if (outcome.error) {
        errors.push(outcome.error)
        continue
      }
      if (outcome.output) {
        outputs.push(outcome.output)
      }
      if (outcome.theme) {
        themeChanges.push(outcome.theme)
      }
      changedKeys.push(assignment.def.key)
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e)
      errors.push(`Couldn't save ${assignment.enteredKey}: ${message}`)
    }
  }

  return {
    output: [...outputs, ...errors].join('\n'),
    hasError: errors.length > 0,
    changedKeys,
    themeChanges,
  }
}
