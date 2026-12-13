// biome-ignore-all assist/source/organizeImports: ANT-ONLY import markers must not be reordered
import { feature } from 'bun:bundle'
import {
  Box,
  Text,
  useTheme,
  useThemeSetting,
  useTerminalFocus,
} from '../../ink.js'
import type { KeyboardEvent } from '../../ink/events/keyboard-event.js'
import * as React from 'react'
import { useState, useCallback, useRef } from 'react'
import {
  useKeybinding,
  useKeybindings,
} from '../../keybindings/useKeybinding.js'
import figures from 'figures'
import {
  type GlobalConfig,
  saveGlobalConfig,
  getCurrentProjectConfig,
  type OutputStyle,
} from '../../utils/config.js'
import { getGlobalConfig } from '../../utils/config.js'
import chalk from 'chalk'
import {
  permissionModeTitle,
  permissionModeFromString,
  toExternalPermissionMode,
  isExternalPermissionMode,
  EXTERNAL_PERMISSION_MODES,
  PERMISSION_MODES,
  type ExternalPermissionMode,
  type PermissionMode,
} from '../../utils/permissions/PermissionMode.js'
import {
  getAutoModeEnabledState,
  hasAutoModeOptInAnySource,
  transitionPlanAutoMode,
} from '../../utils/permissions/permissionSetup.js'
import { logError } from '../../utils/log.js'
import {
  logEvent,
  type AnalyticsMetadata_I_VERIFIED_THIS_IS_NOT_CODE_OR_FILEPATHS,
} from '../../services/analytics-stub.js'
import { ThemePicker } from '../ThemePicker.js'
import {
  useAppState,
  useSetAppState,
  useAppStateStore,
} from '../../state/AppState.js'
import { ModelPicker } from '../ModelPicker.js'
import { modelDisplayString } from '../../utils/model/model.js'
import { ClaudeMdExternalIncludesDialog } from '../ClaudeMdExternalIncludesDialog.js'
import { Dialog } from '../design-system/Dialog.js'
import { Select } from '../CustomSelect/index.js'
import { OutputStylePicker } from '../OutputStylePicker.js'
import { LanguagePicker } from '../LanguagePicker.js'
import { ModelProfileDialog } from './ModelProfileDialog.js'
import {
  DomainRulesDialog,
  deriveDomainRules,
  type DomainRuleLists,
  type DomainRulesResult,
} from './DomainRulesDialog.js'
import { DetailedEffortSettingsDialog } from './DetailedEffortSettingsDialog.js'
import { AntiRepetitionSettingsDialog } from './AntiRepetitionSettingsDialog.js'
import { AntiLoopSettingsDialog } from './AntiLoopSettingsDialog.js'
import { getAdvisorModel } from '../../utils/advisor.js'
import {
  formatProfileSummary,
  prepareMainModelProfile,
  saveModelProfiles,
  type ModelScope,
} from '../../utils/model/modelProfiles.js'
import type {
  AdvisorProfile,
  ModelProfiles,
} from '../../utils/settings/types.js'
import {
  getExternalClaudeMdIncludes,
  getMemoryFiles,
  hasExternalClaudeMdIncludes,
} from 'src/utils/claudemd.js'
import { KeyboardShortcutHint } from '../design-system/KeyboardShortcutHint.js'
import { ConfigurableShortcutHint } from '../ConfigurableShortcutHint.js'
import { Byline } from '../design-system/Byline.js'
import { useTabHeaderFocus } from '../design-system/Tabs.js'
import { useIsInsideModal } from '../../context/modalContext.js'
import { SearchBox } from '../SearchBox.js'
import {
  getInitialSettings,
  getSettingsForSource,
  setModelProfilePreview,
  updateSettingsForSource,
} from '../../utils/settings/settings.js'
import { ANTI_REPETITION_DEFAULTS } from '../../services/antiRepetition/config.js'
import { ANTI_LOOP_DEFAULTS } from '../../services/antiLoop/config.js'
import { getUserMsgOptIn, setUserMsgOptIn } from '../../bootstrap/state.js'
import {
  DEFAULT_OUTPUT_STYLE_NAME,
  OUTPUT_STYLE_CONFIG,
} from 'src/constants/outputStyles.js'
import { isEnvTruthy } from 'src/utils/envUtils.js'
import type {
  LocalJSXCommandContext,
  CommandResultDisplay,
} from '../../commands.js'
import { getFeatureValue_CACHED_MAY_BE_STALE } from '../../services/analytics-stub.js'
import { isAgentSwarmsEnabled } from '../../utils/agentSwarmsEnabled.js'
import {
  getCliTeammateModeOverride,
  clearCliTeammateModeOverride,
} from '../../utils/swarm/backends/teammateModeSnapshot.js'
import { useSearchInput } from '../../hooks/useSearchInput.js'
import { useTerminalSize } from '../../hooks/useTerminalSize.js'
import type { AdvisorPreference } from '../tools/AdvisorTool/prompt.js'
import { isFullscreenEnvEnabled } from '../../utils/fullscreen.js'

function outputStyleDisplayName(style: OutputStyle): string {
  const config = OUTPUT_STYLE_CONFIG[style]
  if (config?.name) return config.name
  if (style === DEFAULT_OUTPUT_STYLE_NAME) return 'Default'
  return style
}

const ADVISOR_PREFERENCE_OPTIONS = [
  {
    label: 'Default',
    value: 'default' as const,
    description:
      'Call advisor for consequential decisions — architecture, security, complex debugging, or when truly stuck.',
  },
  {
    label: 'Prefer advisor',
    value: 'prefer' as const,
    description:
      'Call advisor on every substantive task before writing code or committing to an approach.',
  },
  {
    label: "At user's demand",
    value: 'atUserDemand' as const,
    description:
      'Only call advisor when the user explicitly asks to consult or review with advisor.',
  },
]

const PLAN_MODE_PREFERENCE_OPTIONS = [
  {
    label: 'Default',
    value: 'default' as const,
    description: 'Use the standard Plan Mode guidance.',
  },
  {
    label: 'Only when needed',
    value: 'whenNeeded' as const,
    description:
      'Use Plan Mode only when requested or when the approach needs your approval.',
  },
]

const WEB_FETCH_DOMAIN_RULE_RE = /^WebFetch\(domain:([^)]*)\)$/

function extractFetchDomains(rules: string[] | undefined): string[] {
  return (rules ?? []).flatMap(rule => {
    const match = WEB_FETCH_DOMAIN_RULE_RE.exec(rule)
    return match ? [match[1]!] : []
  })
}

function mergeFetchDomains(
  existing: string[] | undefined,
  domains: string[],
): string[] | undefined {
  const others = (existing ?? []).filter(
    rule => !WEB_FETCH_DOMAIN_RULE_RE.test(rule),
  )
  const merged = [...others, ...domains.map(d => `WebFetch(domain:${d})`)]
  return merged.length > 0 ? merged : undefined
}

function domainRulesSummary(rules: DomainRulesResult): string {
  const parts: string[] = []
  if (rules.search.rules.length > 0) {
    const base = `${rules.search.rules.length} search ${
      rules.search.mode === 'allowlist' ? 'allowed' : 'blocked'
    }`
    parts.push(
      rules.search.mode === 'allowlist' && rules.search.exceptions.length > 0
        ? `${base}, ${rules.search.exceptions.length} excepted`
        : base,
    )
  }
  if (rules.fetch.rules.length > 0) {
    parts.push(
      `${rules.fetch.rules.length} fetch ${
        rules.fetch.mode === 'allowlist' ? 'allowed' : 'blocked'
      }`,
    )
  }
  if (rules.sandbox.rules.length > 0) {
    parts.push(`${rules.sandbox.rules.length} sandbox`)
  }
  return parts.length > 0 ? parts.join(' · ') : 'Not configured'
}

type Props = {
  onClose: (
    result?: string,
    options?: { display?: CommandResultDisplay },
  ) => void
  context: LocalJSXCommandContext
  setTabsHidden: (hidden: boolean) => void
  onEscOwnershipChange?: (ownsEsc: boolean) => void
  contentHeight?: number
}

type SettingBase =
  | {
      id: string
      label: string
    }
  | {
      id: string
      label: React.ReactNode
      searchText: string
    }

type Setting =
  | (SettingBase & {
      value: boolean
      onChange(value: boolean): void
      type: 'boolean'
    })
  | (SettingBase & {
      value: string
      options: string[]
      onChange(value: string): void
      type: 'enum'
    })
  | (SettingBase & {
      // For enums that are set by a custom component, we don't need to pass options,
      // but we still need a value to display in the top-level config menu
      value: string
      onChange(value: string): void
      type: 'managedEnum'
    })

type SubMenu =
  | 'Theme'
  | 'TeammateModel'
  | 'ExternalIncludes'
  | 'OutputStyle'
  | 'AdvisorPreference'
  | 'PlanModePreference'
  | 'Language'
  | 'ModelProfile'
  | 'DomainRules'
  | 'DetailedEffortSettings'
  | 'AntiRepetitionSettings'
  | 'AntiLoopSettings'

export function Config({
  onClose,
  context,
  setTabsHidden,
  onEscOwnershipChange,
  contentHeight,
}: Props): React.ReactNode {
  const { headerFocused, focusHeader } = useTabHeaderFocus()
  const insideModal = useIsInsideModal()
  const [, setTheme] = useTheme()
  const themeSetting = useThemeSetting()
  const [globalConfig, setGlobalConfig] = useState(getGlobalConfig())
  const initialConfig = React.useRef(getGlobalConfig())
  const [settingsData, setSettingsData] = useState(getInitialSettings())
  const initialSettingsData = React.useRef(getInitialSettings())
  const [currentOutputStyle, setCurrentOutputStyle] = useState<OutputStyle>(
    settingsData?.outputStyle || DEFAULT_OUTPUT_STYLE_NAME,
  )
  const initialOutputStyle = React.useRef(currentOutputStyle)
  const [currentAdvisorPreference, setCurrentAdvisorPreference] =
    useState<AdvisorPreference>(settingsData?.advisorPreference ?? 'default')
  const initialAdvisorPreference = React.useRef(currentAdvisorPreference)
  const planModePreference = settingsData.planModePreference ?? 'default'
  const planModePreferenceLabel =
    PLAN_MODE_PREFERENCE_OPTIONS.find(
      option => option.value === planModePreference,
    )?.label ?? 'Default'
  const [currentLanguage, setCurrentLanguage] = useState<string | undefined>(
    settingsData?.language,
  )
  const initialLanguage = React.useRef(currentLanguage)
  const [selectedIndex, setSelectedIndex] = useState(0)
  const selectedIndexRef = React.useRef(selectedIndex)
  // Keep the ref in sync with committed state so non-batched reads
  // (e.g. effects, resize handlers) see the latest value.  Batched
  // navigation handlers write the ref synchronously themselves.
  React.useEffect(() => {
    selectedIndexRef.current = selectedIndex
  }, [selectedIndex])
  const [scrollOffset, setScrollOffset] = useState(0)
  const [isSearchMode, setIsSearchMode] = useState(false)
  const isTerminalFocused = useTerminalFocus()
  const { rows } = useTerminalSize()
  // contentHeight is set by Settings.tsx (same value passed to Tabs to fix
  // pane height across all tabs — prevents layout jank when switching).
  // Reserve ~10 rows for chrome (search box, gaps, footer, scroll hints).
  // Fallback calc for standalone rendering (tests).
  const paneCap = contentHeight ?? Math.min(Math.floor(rows * 0.8), 30)
  const maxVisible = Math.max(5, paneCap - 10)
  const mainLoopModel = useAppState(s => s.mainLoopModel)
  const modelProfiles = useAppState(s => s.settings.modelProfiles)
  const verbose = useAppState(s => s.verbose)
  const thinkingEnabled = useAppState(s => s.thinkingEnabled)
  const [currentModelProfileScope, setCurrentModelProfileScope] =
    useState<ModelScope>('main')
  // Show auto in the default-mode dropdown when the user has opted in OR the
  // config is fully 'enabled' — even if currently circuit-broken ('disabled'),
  // an opted-in user should still see it in settings (it's a temporary state).
  const showAutoInDefaultModePicker = feature('TRANSCRIPT_CLASSIFIER')
    ? hasAutoModeOptInAnySource() || getAutoModeEnabledState() === 'enabled'
    : false
  // Chat/Transcript view picker is visible to entitled users (pass the GB
  // gate) even if they haven't opted in this session — it IS the persistent
  // opt-in. 'chat' written here is read at next startup by main.tsx which
  // sets userMsgOptIn if still entitled.
  /* eslint-disable @typescript-eslint/no-require-imports */
  const showDefaultViewPicker =
    feature('KAIROS') || feature('KAIROS_BRIEF')
      ? (
          require('../../tools/BriefTool/BriefTool.js') as typeof import('../../tools/BriefTool/BriefTool.js')
        ).isBriefEntitled()
      : false
  /* eslint-enable @typescript-eslint/no-require-imports */
  const setAppState = useSetAppState()
  const [changes, setChanges] = useState<{ [key: string]: unknown }>({})
  const initialThinkingEnabled = React.useRef(thinkingEnabled)
  // Per-source settings snapshots for revert-on-escape. getInitialSettings()
  // returns merged-across-sources which can't tell us what to delete vs
  // restore; per-source snapshots + updateSettingsForSource's
  // undefined-deletes-key semantics can. Lazy-init via useState (no setter) to
  // avoid reading settings files on every render — useRef evaluates its arg
  // eagerly even though only the first result is kept.
  const [initialLocalSettings] = useState(() =>
    getSettingsForSource('localSettings'),
  )
  const [initialUserSettings] = useState(() =>
    getSettingsForSource('userSettings'),
  )
  const pendingProfiles = useRef<ModelProfiles | undefined>(undefined)
  const initialThemeSetting = React.useRef(themeSetting)
  // AppState fields Config may modify — snapshot once at mount.
  const store = useAppStateStore()
  const [initialAppState] = useState(() => {
    const state = store.getState()
    return {
      mainLoopModel: state.mainLoopModel,
      mainLoopModelForSession: state.mainLoopModelForSession,
      verbose: state.verbose,
      thinkingEnabled: state.thinkingEnabled,
      isBriefOnly: state.isBriefOnly,
    }
  })
  // Bootstrap state snapshot — userMsgOptIn is outside AppState, so
  // revertChanges needs to restore it separately. Without this, cycling
  // defaultView to 'chat' then Escape leaves the tool active while the
  // display filter reverts — the exact ambient-activation behavior this
  // PR's entitlement/opt-in split is meant to prevent.
  const [initialUserMsgOptIn] = useState(() => getUserMsgOptIn())
  // Model previews are local. Only other controls write through before Enter.
  const isDirty = React.useRef(false)
  const discardModelPreview = useCallback(() => {
    const draft = pendingProfiles.current
    if (!draft) return
    pendingProfiles.current = undefined
    setModelProfilePreview(undefined)
    setAppState(prev => ({
      ...prev,
      ...(draft.main && {
        mainLoopModel: initialAppState.mainLoopModel,
        mainLoopModelForSession: initialAppState.mainLoopModelForSession,
      }),
      settings: getInitialSettings(),
    }))
  }, [initialAppState, setAppState])
  React.useEffect(() => discardModelPreview, [discardModelPreview])
  const [showThinkingWarning, setShowThinkingWarning] = useState(false)
  const [showSubmenu, setShowSubmenu] = useState<SubMenu | null>(null)
  const {
    query: searchQuery,
    setQuery: setSearchQuery,
    cursorOffset: searchCursorOffset,
  } = useSearchInput({
    isActive: isSearchMode && showSubmenu === null && !headerFocused,
    onExit: () => setIsSearchMode(false),
    onExitUp: () => {
      setIsSearchMode(false)
      focusHeader()
    },
    // Ctrl+C/D must reach Settings' useExitOnCtrlCD; 'd' also avoids
    // double-action (delete-char + exit-pending).
    passthroughCtrlKeys: ['c', 'd'],
  })

  // 列表和搜索都由 Config 处理 Esc，避免父级直接关闭而跳过撤销。
  const ownsEsc = !headerFocused
  React.useEffect(() => {
    onEscOwnershipChange?.(ownsEsc)
  }, [ownsEsc, onEscOwnershipChange])
  const isFileCheckpointingAvailable = !isEnvTruthy(
    process.env.CLAUDE_CODE_DISABLE_FILE_CHECKPOINTING,
  )
  const memoryFiles = React.use(getMemoryFiles(true))
  const shouldShowExternalIncludesToggle =
    hasExternalClaudeMdIncludes(memoryFiles)
  function onChangeMainModelConfig(value: string | null): void {
    const previousModel = mainLoopModel
    logEvent('tengu_config_model_changed', {
      from_model:
        previousModel as AnalyticsMetadata_I_VERIFIED_THIS_IS_NOT_CODE_OR_FILEPATHS,
      to_model:
        value as AnalyticsMetadata_I_VERIFIED_THIS_IS_NOT_CODE_OR_FILEPATHS,
    })
    setAppState(prev => ({
      ...prev,
      mainLoopModel: value,
      mainLoopModelForSession: null,
    }))
    setChanges(prev => {
      const valStr = modelDisplayString(value)
      if ('model' in prev) {
        const { model, ...rest } = prev
        return { ...rest, model: valStr }
      }
      return { ...prev, model: valStr }
    })
  }
  function onChangeVerbose(value: boolean): void {
    // Update the global config to persist the setting
    saveGlobalConfig(current => ({ ...current, verbose: value }))
    setGlobalConfig({ ...getGlobalConfig(), verbose: value })

    // Update the app state for immediate UI feedback
    setAppState(prev => ({
      ...prev,
      verbose: value,
    }))
    setChanges(prev => {
      if ('verbose' in prev) {
        const { verbose: _verbose, ...rest } = prev
        return rest
      }
      return { ...prev, verbose: value }
    })
  }

  // TODO: Add MCP servers
  const settingsItems: Setting[] = [
    // Global settings
    {
      id: 'autoCompactEnabled',
      label: 'Auto-compact',
      value: globalConfig.autoCompactEnabled,
      type: 'boolean' as const,
      onChange(autoCompactEnabled: boolean) {
        saveGlobalConfig(current => ({ ...current, autoCompactEnabled }))
        setGlobalConfig({ ...getGlobalConfig(), autoCompactEnabled })
        logEvent('tengu_auto_compact_setting_changed', {
          enabled: autoCompactEnabled,
        })
      },
    },
    {
      id: 'spinnerTipsEnabled',
      label: 'Show tips',
      value: settingsData?.spinnerTipsEnabled ?? true,
      type: 'boolean' as const,
      onChange(spinnerTipsEnabled: boolean) {
        updateSettingsForSource('localSettings', { spinnerTipsEnabled })
        // Update local state to reflect the change immediately
        setSettingsData(prev => ({ ...prev, spinnerTipsEnabled }))
        logEvent('tengu_tips_setting_changed', {
          enabled: spinnerTipsEnabled,
        })
      },
    },
    {
      id: 'prefersReducedMotion',
      label: 'Reduce motion',
      value: settingsData?.prefersReducedMotion ?? false,
      type: 'boolean' as const,
      onChange(prefersReducedMotion: boolean) {
        updateSettingsForSource('localSettings', { prefersReducedMotion })
        setSettingsData(prev => ({ ...prev, prefersReducedMotion }))
        // Sync to AppState so components react immediately
        setAppState(prev => ({
          ...prev,
          settings: {
            ...prev.settings,
            prefersReducedMotion,
          },
        }))
        logEvent('tengu_reduce_motion_setting_changed', {
          enabled: prefersReducedMotion,
        })
      },
    },
    {
      id: 'thinkingEnabled',
      label: 'Thinking mode',
      value: thinkingEnabled ?? true,
      type: 'boolean' as const,
      onChange(enabled: boolean) {
        setAppState(prev => ({
          ...prev,
          thinkingEnabled: enabled,
        }))
        updateSettingsForSource('userSettings', {
          alwaysThinkingEnabled: enabled ? undefined : false,
        })
        logEvent('tengu_thinking_toggled', {
          enabled,
        })
      },
    },
    {
      id: 'antiRepetitionSettings',
      label: 'Anti-Rep',
      value: `${
        settingsData?.antiRepetition?.enabled ?? ANTI_REPETITION_DEFAULTS.enabled
      } · max recoveries: ${
        settingsData?.antiRepetition?.maxRecoveries ??
        ANTI_REPETITION_DEFAULTS.maxRecoveries
      }`,
      type: 'managedEnum' as const,
      onChange: () => {},
    },
    {
      id: 'antiLoopSettings',
      label: 'Anti-Loop',
      value: `${
        settingsData?.antiLoop?.enabled ?? ANTI_LOOP_DEFAULTS.enabled
      } · thresholds: ${(
        settingsData?.antiLoop?.thresholds ?? ANTI_LOOP_DEFAULTS.thresholds
      ).join(',')}`,
      type: 'managedEnum' as const,
      onChange: () => {},
    },
    ...(isFileCheckpointingAvailable
      ? [
          {
            id: 'fileCheckpointingEnabled',
            label: 'Rewind code (checkpoints)',
            value: globalConfig.fileCheckpointingEnabled,
            type: 'boolean' as const,
            onChange(enabled: boolean) {
              saveGlobalConfig(current => ({
                ...current,
                fileCheckpointingEnabled: enabled,
              }))
              setGlobalConfig({
                ...getGlobalConfig(),
                fileCheckpointingEnabled: enabled,
              })
              logEvent('tengu_file_history_snapshots_setting_changed', {
                enabled,
              })
            },
          },
        ]
      : []),
    {
      id: 'verbose',
      label: 'Verbose output',
      value: verbose,
      type: 'boolean',
      onChange: onChangeVerbose,
    },
    {
      id: 'terminalProgressBarEnabled',
      label: 'Terminal progress bar',
      value: globalConfig.terminalProgressBarEnabled,
      type: 'boolean' as const,
      onChange(terminalProgressBarEnabled: boolean) {
        saveGlobalConfig(current => ({
          ...current,
          terminalProgressBarEnabled,
        }))
        setGlobalConfig({
          ...getGlobalConfig(),
          terminalProgressBarEnabled,
        })
        logEvent('tengu_terminal_progress_bar_setting_changed', {
          enabled: terminalProgressBarEnabled,
        })
      },
    },
    ...(getFeatureValue_CACHED_MAY_BE_STALE('tengu_terminal_sidebar', false)
      ? [
          {
            id: 'showStatusInTerminalTab',
            label: 'Show status in terminal tab',
            value: globalConfig.showStatusInTerminalTab ?? false,
            type: 'boolean' as const,
            onChange(showStatusInTerminalTab: boolean) {
              saveGlobalConfig(current => ({
                ...current,
                showStatusInTerminalTab,
              }))
              setGlobalConfig({
                ...getGlobalConfig(),
                showStatusInTerminalTab,
              })
              logEvent('tengu_terminal_tab_status_setting_changed', {
                enabled: showStatusInTerminalTab,
              })
            },
          },
        ]
      : []),
    {
      id: 'showTurnDuration',
      label: 'Show turn duration',
      value: globalConfig.showTurnDuration,
      type: 'boolean' as const,
      onChange(showTurnDuration: boolean) {
        saveGlobalConfig(current => ({ ...current, showTurnDuration }))
        setGlobalConfig({
          ...getGlobalConfig(),
          showTurnDuration,
        })
        logEvent('tengu_show_turn_duration_setting_changed', {
          enabled: showTurnDuration,
        })
      },
    },
    {
      id: 'defaultPermissionMode',
      label: 'Default permission mode',
      value: settingsData?.permissions?.defaultMode || 'default',
      options: (() => {
        const priorityOrder: PermissionMode[] = ['default', 'plan']
        const allModes: readonly PermissionMode[] = feature(
          'TRANSCRIPT_CLASSIFIER',
        )
          ? PERMISSION_MODES
          : EXTERNAL_PERMISSION_MODES
        const excluded: PermissionMode[] = []
        if (
          feature('TRANSCRIPT_CLASSIFIER') &&
          !showAutoInDefaultModePicker
        ) {
          excluded.push('auto')
        }
        return [
          ...priorityOrder,
          ...allModes.filter(
            m => !priorityOrder.includes(m) && !excluded.includes(m),
          ),
        ]
      })(),
      type: 'enum' as const,
      onChange(mode: string) {
        const parsedMode = permissionModeFromString(mode)
        // Internal modes (e.g. auto) are stored directly
        const validatedMode = isExternalPermissionMode(parsedMode)
          ? toExternalPermissionMode(parsedMode)
          : parsedMode
        const result = updateSettingsForSource('userSettings', {
          permissions: {
            ...settingsData?.permissions,
            defaultMode: validatedMode as ExternalPermissionMode,
          },
        })
        if (result.error) {
          logError(result.error)
          return
        }

        // Update local state to reflect the change immediately.
        // validatedMode is typed as the wide PermissionMode union but at
        // runtime is always a PERMISSION_MODES member (the options dropdown
        // is built from that array above), so this narrowing is sound.
        setSettingsData(prev => ({
          ...prev,
          permissions: {
            ...prev?.permissions,
            defaultMode: validatedMode as (typeof PERMISSION_MODES)[number],
          },
        }))
        // Track changes
        setChanges(prev => ({
          ...prev,
          defaultPermissionMode: mode,
        }))
        logEvent('tengu_config_changed', {
          setting:
            'defaultPermissionMode' as AnalyticsMetadata_I_VERIFIED_THIS_IS_NOT_CODE_OR_FILEPATHS,
          value:
            mode as AnalyticsMetadata_I_VERIFIED_THIS_IS_NOT_CODE_OR_FILEPATHS,
        })
      },
    },
    ...(feature('TRANSCRIPT_CLASSIFIER') && showAutoInDefaultModePicker
      ? [
          {
            id: 'useAutoModeDuringPlan',
            label: 'Use auto mode during plan',
            value:
              (
                settingsData as
                  | { useAutoModeDuringPlan?: boolean }
                  | undefined
              )?.useAutoModeDuringPlan ?? true,
            type: 'boolean' as const,
            onChange(useAutoModeDuringPlan: boolean) {
              updateSettingsForSource('userSettings', {
                useAutoModeDuringPlan,
              })
              setSettingsData(prev => ({ ...prev, useAutoModeDuringPlan }))
              // Internal writes suppress the file watcher, so
              // applySettingsChange won't fire. Reconcile directly so
              // mid-plan toggles take effect immediately.
              setAppState(prev => {
                const next = transitionPlanAutoMode(
                  prev.toolPermissionContext,
                )
                if (next === prev.toolPermissionContext) return prev
                return {
                  ...prev,
                  toolPermissionContext: next,
                }
              })
              setChanges(prev => ({
                ...prev,
                'Use auto mode during plan': useAutoModeDuringPlan,
              }))
            },
          },
        ]
      : []),
    {
      id: 'respectGitignore',
      label: 'Respect .gitignore in file picker',
      value: globalConfig.respectGitignore,
      type: 'boolean' as const,
      onChange(respectGitignore: boolean) {
        saveGlobalConfig(current => ({ ...current, respectGitignore }))
        setGlobalConfig({ ...getGlobalConfig(), respectGitignore })
        logEvent('tengu_respect_gitignore_setting_changed', {
          enabled: respectGitignore,
        })
      },
    },
    {
      id: 'copyFullResponse',
      label: 'Always copy full response (skip /copy picker)',
      value: globalConfig.copyFullResponse,
      type: 'boolean' as const,
      onChange(copyFullResponse: boolean) {
        saveGlobalConfig(current => ({ ...current, copyFullResponse }))
        setGlobalConfig({ ...getGlobalConfig(), copyFullResponse })
        logEvent('tengu_config_changed', {
          setting:
            'copyFullResponse' as AnalyticsMetadata_I_VERIFIED_THIS_IS_NOT_CODE_OR_FILEPATHS,
          value:
            String(copyFullResponse) as AnalyticsMetadata_I_VERIFIED_THIS_IS_NOT_CODE_OR_FILEPATHS,
        })
      },
    },
    // Copy-on-select is only meaningful with in-app selection (fullscreen
    // alt-screen mode). In inline mode the terminal emulator owns selection.
    ...(isFullscreenEnvEnabled()
      ? [
          {
            id: 'copyOnSelect',
            label: 'Copy on select',
            value: globalConfig.copyOnSelect ?? true,
            type: 'boolean' as const,
            onChange(copyOnSelect: boolean) {
              saveGlobalConfig(current => ({ ...current, copyOnSelect }))
              setGlobalConfig({ ...getGlobalConfig(), copyOnSelect })
              logEvent('tengu_config_changed', {
                setting:
                  'copyOnSelect' as AnalyticsMetadata_I_VERIFIED_THIS_IS_NOT_CODE_OR_FILEPATHS,
                value:
                  String(copyOnSelect) as AnalyticsMetadata_I_VERIFIED_THIS_IS_NOT_CODE_OR_FILEPATHS,
              })
            },
          },
        ]
      : []),
    {
      id: 'theme',
      label: 'Theme',
      value: themeSetting,
      type: 'managedEnum',
      onChange: setTheme,
    },
    {
      id: 'notifChannel',
      label:
        feature('KAIROS') || feature('KAIROS_PUSH_NOTIFICATION')
          ? 'Local notifications'
          : 'Notifications',
      value: globalConfig.preferredNotifChannel,
      options: [
        'auto',
        'iterm2',
        'terminal_bell',
        'iterm2_with_bell',
        'kitty',
        'ghostty',
        'notifications_disabled',
      ],
      type: 'enum',
      onChange(notifChannel: GlobalConfig['preferredNotifChannel']) {
        saveGlobalConfig(current => ({
          ...current,
          preferredNotifChannel: notifChannel,
        }))
        setGlobalConfig({
          ...getGlobalConfig(),
          preferredNotifChannel: notifChannel,
        })
      },
    },
    ...(feature('KAIROS') || feature('KAIROS_PUSH_NOTIFICATION')
      ? [
          {
            id: 'taskCompleteNotifEnabled',
            label: 'Push when idle',
            value: globalConfig.taskCompleteNotifEnabled ?? false,
            type: 'boolean' as const,
            onChange(taskCompleteNotifEnabled: boolean) {
              saveGlobalConfig(current => ({
                ...current,
                taskCompleteNotifEnabled,
              }))
              setGlobalConfig({
                ...getGlobalConfig(),
                taskCompleteNotifEnabled,
              })
            },
          },
          {
            id: 'inputNeededNotifEnabled',
            label: 'Push when input needed',
            value: globalConfig.inputNeededNotifEnabled ?? false,
            type: 'boolean' as const,
            onChange(inputNeededNotifEnabled: boolean) {
              saveGlobalConfig(current => ({
                ...current,
                inputNeededNotifEnabled,
              }))
              setGlobalConfig({
                ...getGlobalConfig(),
                inputNeededNotifEnabled,
              })
            },
          },
          {
            id: 'agentPushNotifEnabled',
            label: 'Push when Claudium decides',
            value: globalConfig.agentPushNotifEnabled ?? false,
            type: 'boolean' as const,
            onChange(agentPushNotifEnabled: boolean) {
              saveGlobalConfig(current => ({
                ...current,
                agentPushNotifEnabled,
              }))
              setGlobalConfig({
                ...getGlobalConfig(),
                agentPushNotifEnabled,
              })
            },
          },
        ]
      : []),
    {
      id: 'outputStyle',
      label: 'Output style',
      value: outputStyleDisplayName(currentOutputStyle),
      type: 'managedEnum' as const,
      onChange: () => {}, // handled by OutputStylePicker submenu
    },
    {
      id: 'advisorPreference',
      label: 'Advisor preference',
      value:
        ADVISOR_PREFERENCE_OPTIONS.find(
          o => o.value === currentAdvisorPreference,
        )?.label ?? currentAdvisorPreference,
      type: 'managedEnum' as const,
      onChange: () => {}, // handled by AdvisorPreferencePicker submenu
    },
    {
      id: 'planModePreference',
      label: 'Plan mode preference',
      value: planModePreferenceLabel,
      type: 'managedEnum' as const,
      onChange: () => {},
    },
    {
      id: 'domainRules',
      label: 'Domain rules (search · fetch · sandbox)',
      value: domainRulesSummary(
        deriveDomainRules({
          searchAllowed: settingsData?.webSearch?.allowedDomains ?? [],
          searchBlocked: settingsData?.webSearch?.blockedDomains ?? [],
          fetchAllow: extractFetchDomains(settingsData?.permissions?.allow),
          fetchDeny: extractFetchDomains(settingsData?.permissions?.deny),
          sandboxAllowed:
            settingsData?.sandbox?.network?.allowedDomains ?? [],
        }),
      ),
      type: 'managedEnum' as const,
      onChange: () => {}, // handled by DomainRulesDialog submenu
    },
    {
      id: 'detailedEffortSettings',
      label: 'Detailed effort settings',
      value: `search: ${
        settingsData?.webSearch?.effort ?? 'inherit'
      } · title: ${settingsData?.sessionTitle?.effort ?? 'inherit'}`,
      type: 'managedEnum' as const,
      onChange: () => {}, // handled by DetailedEffortSettingsDialog submenu
    },
    ...(showDefaultViewPicker
      ? [
          {
            id: 'defaultView',
            label: 'What you see by default',
            // 'default' means the setting is unset — currently resolves to
            // transcript (main.tsx falls through when defaultView !== 'chat').
            // String() narrows the conditional-schema-spread union to string.
            value:
              settingsData?.defaultView === undefined
                ? 'default'
                : String(settingsData.defaultView),
            options: ['transcript', 'chat', 'default'],
            type: 'enum' as const,
            onChange(selected: string) {
              const defaultView =
                selected === 'default'
                  ? undefined
                  : (selected as 'chat' | 'transcript')
              updateSettingsForSource('localSettings', { defaultView })
              setSettingsData(prev => ({ ...prev, defaultView }))
              const nextBrief = defaultView === 'chat'
              setAppState(prev => {
                if (prev.isBriefOnly === nextBrief) return prev
                return {
                  ...prev,
                  isBriefOnly: nextBrief,
                }
              })
              // Keep userMsgOptIn in sync so the tool list follows the view.
              // Two-way now (same as /brief) — accepting a cache invalidation
              // is better than leaving the tool on after switching away.
              // Reverted on Escape via initialUserMsgOptIn snapshot.
              setUserMsgOptIn(nextBrief)
              setChanges(prev => ({
                ...prev,
                'Default view': selected,
              }))
              logEvent('tengu_default_view_setting_changed', {
                value:
                  (defaultView ?? 'unset') as AnalyticsMetadata_I_VERIFIED_THIS_IS_NOT_CODE_OR_FILEPATHS,
              })
            },
          },
        ]
      : []),
    {
      id: 'language',
      label: 'Language',
      value: currentLanguage ?? 'Default (English)',
      type: 'managedEnum' as const,
      onChange: () => {}, // handled by LanguagePicker submenu
    },
    {
      id: 'editorMode',
      label: 'Editor mode',
      // Convert 'emacs' to 'normal' for backward compatibility
      value:
        globalConfig.editorMode === 'emacs'
          ? 'normal'
          : globalConfig.editorMode || 'normal',
      options: ['normal', 'vim'],
      type: 'enum',
      onChange(value: string) {
        saveGlobalConfig(current => ({
          ...current,
          editorMode: value as GlobalConfig['editorMode'],
        }))
        setGlobalConfig({
          ...getGlobalConfig(),
          editorMode: value as GlobalConfig['editorMode'],
        })
        logEvent('tengu_editor_mode_changed', {
          mode: value as AnalyticsMetadata_I_VERIFIED_THIS_IS_NOT_CODE_OR_FILEPATHS,
          source:
            'config_panel' as AnalyticsMetadata_I_VERIFIED_THIS_IS_NOT_CODE_OR_FILEPATHS,
        })
      },
    },
    {
      id: 'modelProfileMain',
      label: 'Model',
      value: formatProfileSummary(modelProfiles?.main ?? {}, 'main'),
      type: 'managedEnum' as const,
      onChange: () => {},
    },
    {
      id: 'modelProfileSubagent',
      label: 'Subagent Model',
      value: formatProfileSummary(modelProfiles?.subagent ?? {}, 'subagent'),
      type: 'managedEnum' as const,
      onChange: () => {},
    },
    {
      id: 'modelProfileAdvisor',
      label: 'Advisor Model',
      value: formatProfileSummary(modelProfiles?.advisor ?? {}, 'advisor'),
      type: 'managedEnum' as const,
      onChange: () => {},
    },
    // Teammate mode (only shown when agent swarms are enabled)
    ...(isAgentSwarmsEnabled()
      ? (() => {
          const cliOverride = getCliTeammateModeOverride()
          const label = cliOverride
            ? `Teammate mode [overridden: ${cliOverride}]`
            : 'Teammate mode'
          return [
            {
              id: 'teammateMode',
              label,
              value: globalConfig.teammateMode ?? 'auto',
              options: ['auto', 'tmux', 'in-process'],
              type: 'enum' as const,
              onChange(mode: string) {
                if (
                  mode !== 'auto' &&
                  mode !== 'tmux' &&
                  mode !== 'in-process'
                ) {
                  return
                }
                // Clear CLI override and set new mode (pass mode to avoid race condition)
                clearCliTeammateModeOverride(mode)
                saveGlobalConfig(current => ({
                  ...current,
                  teammateMode: mode,
                }))
                setGlobalConfig({ ...getGlobalConfig(), teammateMode: mode })
                logEvent('tengu_teammate_mode_changed', {
                  mode:
                    mode as AnalyticsMetadata_I_VERIFIED_THIS_IS_NOT_CODE_OR_FILEPATHS,
                })
              },
            },
            {
              id: 'teammateDefaultModel',
              label: 'Default teammate model',
              value: teammateModelDisplayString(
                globalConfig.teammateDefaultModel,
              ),
              type: 'managedEnum' as const,
              onChange() {},
            },
          ]
        })()
      : []),
    ...(shouldShowExternalIncludesToggle
      ? [
          {
            id: 'showExternalIncludesDialog',
            label: 'External CLAUDE.md includes',
            value: (() => {
              const projectConfig = getCurrentProjectConfig()
              if (projectConfig.hasClaudeMdExternalIncludesApproved) {
                return 'true'
              }
              return 'false'
            })(),
            type: 'managedEnum' as const,
            onChange() {
              // Will be handled by toggleSetting function
            },
          },
        ]
      : []),
  ]

  // Filter settings based on search query
  const filteredSettingsItems = React.useMemo(() => {
    if (!searchQuery) return settingsItems
    const lowerQuery = searchQuery.toLowerCase()
    return settingsItems.filter(setting => {
      if (setting.id.toLowerCase().includes(lowerQuery)) return true
      const searchableText =
        'searchText' in setting ? setting.searchText : setting.label
      return searchableText.toLowerCase().includes(lowerQuery)
    })
  }, [settingsItems, searchQuery])

  // Adjust selected index when filtered list shrinks, and keep the selected
  // item visible when maxVisible changes (e.g., terminal resize).
  React.useEffect(() => {
    if (selectedIndex >= filteredSettingsItems.length) {
      const newIndex = Math.max(0, filteredSettingsItems.length - 1)
      setSelectedIndex(newIndex)
      setScrollOffset(Math.max(0, newIndex - maxVisible + 1))
      return
    }
    setScrollOffset(prev => {
      if (selectedIndex < prev) return selectedIndex
      if (selectedIndex >= prev + maxVisible) return selectedIndex - maxVisible + 1
      return prev
    })
  }, [filteredSettingsItems.length, selectedIndex, maxVisible])

  // Keep the selected item visible within the scroll window.
  // Called synchronously from navigation handlers to avoid a render frame
  // where the selected item falls outside the visible window.
  const adjustScrollOffset = useCallback(
    (newIndex: number) => {
      setScrollOffset(prev => {
        if (newIndex < prev) return newIndex
        if (newIndex >= prev + maxVisible) return newIndex - maxVisible + 1
        return prev
      })
    },
    [maxVisible],
  )

  // Enter commits model previews and keeps the other changes already applied.
  const handleSaveAndClose = useCallback(() => {
    // Submenu handling: each submenu has its own Enter/Esc — don't close
    // the whole panel while one is open.
    if (showSubmenu !== null) {
      return
    }
    const draft = pendingProfiles.current
    if (draft) {
      const { error } = saveModelProfiles(draft)
      if (error) {
        discardModelPreview()
        onClose(`Failed to save settings: ${error.message}`, {
          display: 'system',
        })
        return
      }
      pendingProfiles.current = undefined
      setModelProfilePreview(undefined)
    }
    // Log any changes that were made
    // TODO: Make these proper messages
    const formattedChanges: string[] = Object.entries(changes).map(
      ([key, value]) => {
        logEvent('tengu_config_changed', {
          key: key as AnalyticsMetadata_I_VERIFIED_THIS_IS_NOT_CODE_OR_FILEPATHS,
          value:
            value as AnalyticsMetadata_I_VERIFIED_THIS_IS_NOT_CODE_OR_FILEPATHS,
        })
        // Advisor Model toggles use Enabled/Disabled like boolean settings
        if (
          key === 'Advisor Model' &&
          (value === 'Enabled' || value === 'Disabled')
        ) {
          return `${value} advisor`
        }
        return `Set ${key} to ${chalk.bold(value)}`
      },
    )
    if (globalConfig.theme !== initialConfig.current.theme) {
      formattedChanges.push(`Set theme to ${chalk.bold(globalConfig.theme)}`)
    }
    if (
      globalConfig.preferredNotifChannel !==
      initialConfig.current.preferredNotifChannel
    ) {
      formattedChanges.push(
        `Set notifications to ${chalk.bold(globalConfig.preferredNotifChannel)}`,
      )
    }
    if (currentOutputStyle !== initialOutputStyle.current) {
      formattedChanges.push(
        `Set output style to ${chalk.bold(currentOutputStyle)}`,
      )
    }
    if (currentAdvisorPreference !== initialAdvisorPreference.current) {
      formattedChanges.push(
        `Set advisor preference to ${chalk.bold(currentAdvisorPreference)}`,
      )
    }
    if (
      planModePreference !==
      (initialSettingsData.current.planModePreference ?? 'default')
    ) {
      formattedChanges.push(
        `Set plan mode preference to ${chalk.bold(planModePreferenceLabel)}`,
      )
    }
    if (currentLanguage !== initialLanguage.current) {
      formattedChanges.push(
        `Set response language to ${chalk.bold(currentLanguage ?? 'Default (English)')}`,
      )
    }
    if (globalConfig.editorMode !== initialConfig.current.editorMode) {
      formattedChanges.push(
        `Set editor mode to ${chalk.bold(globalConfig.editorMode || 'emacs')}`,
      )
    }
    if (
      globalConfig.autoCompactEnabled !==
      initialConfig.current.autoCompactEnabled
    ) {
      formattedChanges.push(
        `${globalConfig.autoCompactEnabled ? 'Enabled' : 'Disabled'} auto-compact`,
      )
    }
    if (
      globalConfig.respectGitignore !== initialConfig.current.respectGitignore
    ) {
      formattedChanges.push(
        `${
          globalConfig.respectGitignore ? 'Enabled' : 'Disabled'
        } respect .gitignore in file picker`,
      )
    }
    if (
      globalConfig.copyFullResponse !==
      initialConfig.current.copyFullResponse
    ) {
      formattedChanges.push(
        `${
          globalConfig.copyFullResponse ? 'Enabled' : 'Disabled'
        } always copy full response`,
      )
    }
    if (
      globalConfig.copyOnSelect !== initialConfig.current.copyOnSelect
    ) {
      formattedChanges.push(
        `${
          globalConfig.copyOnSelect ? 'Enabled' : 'Disabled'
        } copy on select`,
      )
    }
    if (
      globalConfig.terminalProgressBarEnabled !==
      initialConfig.current.terminalProgressBarEnabled
    ) {
      formattedChanges.push(
        `${
          globalConfig.terminalProgressBarEnabled ? 'Enabled' : 'Disabled'
        } terminal progress bar`,
      )
    }
    if (
      globalConfig.showStatusInTerminalTab !==
      initialConfig.current.showStatusInTerminalTab
    ) {
      formattedChanges.push(
        `${
          globalConfig.showStatusInTerminalTab ? 'Enabled' : 'Disabled'
        } terminal tab status`,
      )
    }
    if (
      globalConfig.showTurnDuration !==
      initialConfig.current.showTurnDuration
    ) {
      formattedChanges.push(
        `${globalConfig.showTurnDuration ? 'Enabled' : 'Disabled'} turn duration`,
      )
    }
    if (isDirty.current || draft) {
      store.setState(prev => ({ ...prev, settings: getInitialSettings() }))
    }
    if (formattedChanges.length > 0) {
      onClose(formattedChanges.join('\n'))
    } else {
      onClose('Config dialog dismissed', {
        display: 'system',
      })
    }
  }, [
    showSubmenu,
    changes,
    globalConfig,
    currentOutputStyle,
    currentAdvisorPreference,
    currentLanguage,
    planModePreference,
    planModePreferenceLabel,
    discardModelPreview,
    store,
    onClose,
  ])

  // Restore all state stores to their mount-time snapshots. Changes are
  // applied to disk/AppState immediately on toggle, so "cancel" means
  // actively writing the old values back.
  const revertChanges = useCallback(() => {
    // Theme: restores ThemeProvider React state. Must run before the global
    // config overwrite since setTheme internally calls saveGlobalConfig with
    // a partial update — we want the full snapshot to be the last write.
    if (themeSetting !== initialThemeSetting.current) {
      setTheme(initialThemeSetting.current)
    }
    // Global config: full overwrite from snapshot. saveGlobalConfig skips if
    // the returned ref equals current (test mode checks ref; prod writes to
    // disk but content is identical).
    saveGlobalConfig(() => initialConfig.current)
    // Settings files: restore each key Config may have touched. undefined
    // deletes the key (updateSettingsForSource customizer at settings.ts:368).
    const il = initialLocalSettings
    updateSettingsForSource('localSettings', {
      spinnerTipsEnabled: il?.spinnerTipsEnabled,
      prefersReducedMotion: il?.prefersReducedMotion,
      defaultView: il?.defaultView,
      outputStyle: il?.outputStyle,
      advisorPreference: il?.advisorPreference,
    })
    const iu = initialUserSettings
    updateSettingsForSource('userSettings', {
      alwaysThinkingEnabled: iu?.alwaysThinkingEnabled,
      antiRepetition:
        iu?.antiRepetition === undefined
          ? undefined
          : {
              ...iu.antiRepetition,
              enabled: iu.antiRepetition.enabled,
              autoResume: iu.antiRepetition.autoResume,
              maxRecoveries: iu.antiRepetition.maxRecoveries,
            },
      antiLoop:
        iu?.antiLoop === undefined
          ? undefined
          : {
              ...iu.antiLoop,
              enabled: iu.antiLoop.enabled,
              thresholds: iu.antiLoop.thresholds,
              argumentsPreviewChars: iu.antiLoop.argumentsPreviewChars,
            },
      minimumVersion: iu?.minimumVersion,
      advisorPreference: iu?.advisorPreference,
      planModePreference: iu?.planModePreference,
      language: iu?.language,
      // Restore the initial user snapshot; explicit undefined removes fields added this session.
      webSearch:
        iu?.webSearch === undefined
          ? undefined
          : {
              allowedDomains: iu.webSearch.allowedDomains,
              blockedDomains: iu.webSearch.blockedDomains,
              effort: iu.webSearch.effort,
            },
      sessionTitle:
        iu?.sessionTitle === undefined
          ? undefined
          : {
              effort: iu.sessionTitle.effort,
            },
      ...(feature('TRANSCRIPT_CLASSIFIER')
        ? {
            useAutoModeDuringPlan: (
              iu as { useAutoModeDuringPlan?: boolean } | undefined
            )?.useAutoModeDuringPlan,
          }
        : {}),
      // ThemePicker's Ctrl+T writes this key directly — include it so the
      // disk state reverts along with the in-memory AppState.settings restore.
      syntaxHighlightingDisabled: iu?.syntaxHighlightingDisabled,
      // permissions: the defaultMode onChange (above) spreads the MERGED
      // settingsData.permissions into userSettings — project/policy allow/deny
      // arrays can leak to disk. Spread the full initial snapshot so the
      // mergeWith array-customizer (settings.ts:375) replaces leaked arrays.
      // Explicitly include allow/deny/defaultMode so undefined triggers the
      // customizer's delete path even when iu.permissions lacks those keys.
      permissions:
        iu?.permissions === undefined
          ? undefined
          : {
              ...iu.permissions,
              allow: iu.permissions.allow,
              deny: iu.permissions.deny,
              defaultMode: iu.permissions.defaultMode,
            },
      // sandbox: restore the mount-time snapshot. Missing nested keys must be
      // explicitly undefined so updateSettingsForSource deletes them.
      sandbox:
        iu?.sandbox === undefined
          ? undefined
          : {
              ...iu.sandbox,
              network:
                iu.sandbox.network === undefined
                  ? undefined
                  : {
                      ...iu.sandbox.network,
                      allowedDomains: iu.sandbox.network.allowedDomains,
                    },
            },
    })
    // AppState: batch-restore all possibly-touched fields.
    const ia = initialAppState
    setAppState(prev => ({
      ...prev,
      verbose: ia.verbose,
      thinkingEnabled: ia.thinkingEnabled,
      isBriefOnly: ia.isBriefOnly,
      settings: getInitialSettings(),
      // Reconcile auto-mode state after useAutoModeDuringPlan revert above —
      // the onChange handler may have activated/deactivated auto mid-plan.
      toolPermissionContext: transitionPlanAutoMode(prev.toolPermissionContext),
    }))
    // Bootstrap state: restore userMsgOptIn. Only touched by the defaultView
    // onChange above, so no feature() guard needed here (that path only
    // exists when showDefaultViewPicker is true).
    if (getUserMsgOptIn() !== initialUserMsgOptIn) {
      setUserMsgOptIn(initialUserMsgOptIn)
    }
  }, [
    themeSetting,
    setTheme,
    initialLocalSettings,
    initialUserSettings,
    initialAppState,
    initialUserMsgOptIn,
    setAppState,
  ])

  // Escape: revert all changes (if any) and close.
  const handleEscape = useCallback(() => {
    if (showSubmenu !== null) {
      return
    }
    discardModelPreview()
    if (isDirty.current) {
      revertChanges()
    }
    onClose('Config dialog dismissed', {
      display: 'system',
    })
  }, [showSubmenu, discardModelPreview, revertChanges, onClose])

  // Disable when submenu is open so the submenu's Dialog handles ESC, and in
  // search mode so the onKeyDown handler (which clears-then-exits search)
  // wins — otherwise Escape in search would jump straight to revert+close.
  useKeybinding('confirm:no', handleEscape, {
    context: 'Settings',
    isActive: showSubmenu === null && !isSearchMode && !headerFocused,
  })
  // Save-and-close fires on Enter only when not in search mode (Enter there
  // exits search to the list — see the isSearchMode branch in handleKeyDown).
  useKeybinding('settings:close', handleSaveAndClose, {
    context: 'Settings',
    isActive: showSubmenu === null && !isSearchMode && !headerFocused,
  })

  // Settings navigation and toggle actions via configurable keybindings.
  // Only active when not in search mode and no submenu is open.
  const toggleSetting = useCallback(() => {
    const setting = filteredSettingsItems[selectedIndexRef.current]
    if (!setting || !setting.onChange) {
      return
    }
    if (setting.type === 'boolean') {
      isDirty.current = true
      setting.onChange(!setting.value)
      if (setting.id === 'thinkingEnabled') {
        const newValue = !setting.value
        const backToInitial = newValue === initialThinkingEnabled.current
        if (backToInitial) {
          setShowThinkingWarning(false)
        } else if (context.messages.some(m => m.type === 'assistant')) {
          setShowThinkingWarning(true)
        }
      }
      return
    }
    if (
      setting.id === 'theme' ||
      setting.id === 'modelProfileMain' ||
      setting.id === 'modelProfileSubagent' ||
      setting.id === 'modelProfileAdvisor' ||
      setting.id === 'teammateDefaultModel' ||
      setting.id === 'showExternalIncludesDialog' ||
      setting.id === 'outputStyle' ||
      setting.id === 'advisorPreference' ||
      setting.id === 'planModePreference' ||
      setting.id === 'language' ||
      setting.id === 'domainRules' ||
      setting.id === 'detailedEffortSettings' ||
      setting.id === 'antiRepetitionSettings' ||
      setting.id === 'antiLoopSettings'
    ) {
      // managedEnum items open a submenu — isDirty is set by the submenu's
      // completion callback, not here (submenu may be cancelled).
      switch (setting.id) {
        case 'theme':
          setShowSubmenu('Theme')
          setTabsHidden(true)
          return
        case 'modelProfileMain':
          setCurrentModelProfileScope('main')
          setShowSubmenu('ModelProfile')
          setTabsHidden(true)
          return
        case 'modelProfileSubagent':
          setCurrentModelProfileScope('subagent')
          setShowSubmenu('ModelProfile')
          setTabsHidden(true)
          return
        case 'modelProfileAdvisor':
          setCurrentModelProfileScope('advisor')
          setShowSubmenu('ModelProfile')
          setTabsHidden(true)
          return
        case 'teammateDefaultModel':
          setShowSubmenu('TeammateModel')
          setTabsHidden(true)
          return
        case 'showExternalIncludesDialog':
          setShowSubmenu('ExternalIncludes')
          setTabsHidden(true)
          return
        case 'outputStyle':
          setShowSubmenu('OutputStyle')
          setTabsHidden(true)
          return
        case 'advisorPreference':
          setShowSubmenu('AdvisorPreference')
          setTabsHidden(true)
          return
        case 'planModePreference':
          setShowSubmenu('PlanModePreference')
          setTabsHidden(true)
          return
        case 'language':
          setShowSubmenu('Language')
          setTabsHidden(true)
          return
        case 'domainRules':
          setShowSubmenu('DomainRules')
          setTabsHidden(true)
          return
        case 'detailedEffortSettings':
          setShowSubmenu('DetailedEffortSettings')
          setTabsHidden(true)
          return
        case 'antiRepetitionSettings':
          setShowSubmenu('AntiRepetitionSettings')
          setTabsHidden(true)
          return
        case 'antiLoopSettings':
          setShowSubmenu('AntiLoopSettings')
          setTabsHidden(true)
          return
      }
    }
    if (setting.type === 'enum') {
      isDirty.current = true
      const currentIndex = setting.options.indexOf(setting.value)
      const nextIndex = (currentIndex + 1) % setting.options.length
      setting.onChange(setting.options[nextIndex]!)
      return
    }
  }, [filteredSettingsItems, selectedIndex, setTabsHidden])
  const moveSelection = (delta: -1 | 1): void => {
    setShowThinkingWarning(false)
    const prev = selectedIndexRef.current
    const newIndex = Math.max(
      0,
      Math.min(filteredSettingsItems.length - 1, prev + delta),
    )
    selectedIndexRef.current = newIndex
    setSelectedIndex(newIndex)
    adjustScrollOffset(newIndex)
  }
  useKeybindings(
    {
      'select:previous': () => {
        if (selectedIndexRef.current === 0) {
          // ↑ at top enters search mode so users can type-to-filter after
          // reaching the list boundary. Wheel-up (scroll:lineUp) clamps
          // instead — overshoot shouldn't move focus away from the list.
          setShowThinkingWarning(false)
          setIsSearchMode(true)
          setScrollOffset(0)
        } else {
          moveSelection(-1)
        }
      },
      'select:next': () => moveSelection(1),
      // Wheel. ScrollKeybindingHandler's scroll:line* returns false (not
      // consumed) when the ScrollBox content fits — which it always does
      // here because the list is paginated (slice). The event falls through
      // to this handler which navigates the list, clamping at boundaries.
      'scroll:lineUp': () => moveSelection(-1),
      'scroll:lineDown': () => moveSelection(1),
      'select:accept': toggleSetting,
      'settings:search': () => {
        setIsSearchMode(true)
        setSearchQuery('')
      },
    },
    {
      context: 'Settings',
      isActive: showSubmenu === null && !isSearchMode && !headerFocused,
    },
  )

  // Combined key handling across search/list modes. Branch order mirrors
  // the original useInput gate priority: submenu and header short-circuit
  // first (their own handlers own input), then search vs. list.
  const handleKeyDown = useCallback(
    (e: KeyboardEvent) => {
      if (showSubmenu !== null) return
      if (headerFocused) return
      // Search mode: Esc clears then exits, Enter/↓ moves to the list.
      if (isSearchMode) {
        if (e.key === 'escape') {
          e.preventDefault()
          if (searchQuery.length > 0) {
            setSearchQuery('')
          } else {
            setIsSearchMode(false)
          }
          return
        }
        // Empty query: left/right/tab/space act as list-mode navigation
        // so that the first keypress after re-opening /config behaves the
        // same as subsequent keypresses — no mode-switch preamble.
        if (
          searchQuery.length === 0 &&
          (e.key === 'left' ||
            e.key === 'right' ||
            e.key === 'tab' ||
            e.key === 'space')
        ) {
          e.preventDefault()
          setIsSearchMode(false)
        }
        if (e.key === 'return' || e.key === 'down' || e.key === 'wheeldown') {
          e.preventDefault()
          setIsSearchMode(false)
          setSelectedIndex(0)
          setScrollOffset(0)
        }
        return
      }
      // List mode: left/right/tab cycle the selected option's value. These
      // keys used to switch tabs; now they only do so when the tab row is
      // explicitly focused (see headerFocused in Settings.tsx).
      if (e.key === 'left' || e.key === 'right' || e.key === 'tab') {
        e.preventDefault()
        toggleSetting()
        return
      }
      // Fallback: printable characters (other than those bound to actions)
      // enter search mode. Carve out j/k// — useKeybindings (still on the
      // useInput path) consumes these via stopImmediatePropagation, but
      // onKeyDown dispatches independently so we must skip them explicitly.
      if (e.ctrl || e.meta) return
      if (e.key === 'j' || e.key === 'k' || e.key === '/') return
      if (e.key.length === 1 && e.key !== ' ') {
        e.preventDefault()
        setIsSearchMode(true)
        setSearchQuery(e.key)
      }
    },
    [showSubmenu, headerFocused, isSearchMode, searchQuery, setSearchQuery, toggleSetting],
  )

  return (
    <Box
      flexDirection="column"
      width="100%"
      tabIndex={0}
      autoFocus
      onKeyDown={handleKeyDown}
    >
      {showSubmenu === 'Theme' ? (
        <>
          <ThemePicker
            onThemeSelect={theme => {
              isDirty.current = true
              setTheme(theme)
              setShowSubmenu(null)
              setTabsHidden(false)
            }}
            onCancel={() => {
              setShowSubmenu(null)
              setTabsHidden(false)
            }}
            hideEscToCancel
            skipExitHandling={true} // Skip exit handling as Config already handles it
          />
          <Box>
            <Text dimColor italic>
              <Byline>
                <KeyboardShortcutHint shortcut="Enter" action="select" />
                <ConfigurableShortcutHint
                  action="confirm:no"
                  context="Confirmation"
                  fallback="Esc"
                  description="cancel"
                />
              </Byline>
            </Text>
          </Box>
        </>
      ) : showSubmenu === 'ModelProfile' ? (
        (() => {
          const scope = currentModelProfileScope
          const profile: AdvisorProfile = modelProfiles?.[scope] ?? {}
          const titles: Record<ModelScope, string> = {
            main: 'Model',
            subagent: 'Subagent Model',
            advisor: 'Advisor Model',
          }
          const rawAdvisorEnabled = profile.enabled
          const effectiveAdvisorEnabled =
            scope === 'advisor'
              ? rawAdvisorEnabled === true ||
                (rawAdvisorEnabled !== false && Boolean(getAdvisorModel()))
              : undefined
          return (
            <>
              <ModelProfileDialog
                title={titles[scope]}
                showEnabled={scope === 'advisor'}
                initialEnabled={effectiveAdvisorEnabled}
                initialEnabledValue={
                  scope === 'advisor' ? rawAdvisorEnabled : undefined
                }
                initialModel={profile.model}
                initialContext={profile.contextWindowTokens}
                initialEffort={profile.reasoningEffort}
                thinkingDisabled={scope === 'main' && !thinkingEnabled}
                onComplete={newProfile => {
                  const normalizedProfile = Object.fromEntries(
                    Object.entries(newProfile).map(([key, value]) => [
                      key,
                      value === null ? undefined : value,
                    ]),
                  ) as AdvisorProfile
                  const mergedProfile = { ...profile, ...normalizedProfile }
                  const newSummary = formatProfileSummary(mergedProfile, scope)
                  if (
                    (
                      Object.keys(normalizedProfile) as (keyof AdvisorProfile)[]
                    ).some(key => profile[key] !== normalizedProfile[key])
                  ) {
                    const draft = { ...pendingProfiles.current }
                    if (scope === 'main') {
                      const parsed = prepareMainModelProfile(normalizedProfile)
                      if (!parsed.success) {
                        onClose(`Failed to save settings: ${parsed.error.message}`, {
                          display: 'system',
                        })
                        return
                      }
                      draft.main = parsed.data
                    } else {
                      draft[scope] = { ...draft[scope], ...normalizedProfile }
                    }
                    pendingProfiles.current = draft
                    setModelProfilePreview(draft)
                    store.setState(prev => ({
                      ...prev,
                      ...(scope === 'main' && {
                        mainLoopModel: null,
                        mainLoopModelForSession: null,
                      }),
                      settings: getInitialSettings(),
                    }))
                    // For advisor, detect if only the enabled toggle changed.
                    // In that case use boolean format; otherwise show full summary.
                    let displayValue = newSummary
                    if (scope === 'advisor' && newProfile.enabled !== undefined) {
                      const prevEnabled = (profile as { enabled?: boolean })
                        .enabled
                      const prevWithoutEnabled: Record<string, unknown> = {
                        ...profile,
                      }
                      delete prevWithoutEnabled.enabled
                      const newWithoutEnabled: Record<string, unknown> = {
                        ...mergedProfile,
                      }
                      delete newWithoutEnabled.enabled
                      const detailsUnchanged =
                        JSON.stringify(prevWithoutEnabled) ===
                        JSON.stringify(newWithoutEnabled)
                      if (
                        detailsUnchanged &&
                        prevEnabled !== mergedProfile.enabled
                      ) {
                        displayValue = mergedProfile.enabled
                          ? 'Enabled'
                          : 'Disabled'
                      }
                    }
                    setChanges(prev => ({
                      ...prev,
                      [titles[scope]]: displayValue,
                    }))
                  }
                  setShowSubmenu(null)
                  setTabsHidden(false)
                }}
                onCancel={() => {
                  setShowSubmenu(null)
                  setTabsHidden(false)
                }}
              />
            </>
          )
        })()
      ) : showSubmenu === 'TeammateModel' ? (
        <>
          <ModelPicker
            initial={globalConfig.teammateDefaultModel ?? null}
            skipSettingsWrite
            headerText="Default model for newly spawned teammates. The leader can override via the tool call's model parameter."
            onSelect={(model, _effort) => {
              setShowSubmenu(null)
              setTabsHidden(false)
              // First-open-then-Enter from unset: picker highlights "Default"
              // (initial=null) and confirming would write null, silently
              // switching Opus-fallback → follow-leader. Treat as no-op.
              if (
                globalConfig.teammateDefaultModel === undefined &&
                model === null
              ) {
                return
              }
              isDirty.current = true
              saveGlobalConfig(current =>
                current.teammateDefaultModel === model
                  ? current
                  : { ...current, teammateDefaultModel: model },
              )
              setGlobalConfig({
                ...getGlobalConfig(),
                teammateDefaultModel: model,
              })
              setChanges(prev => ({
                ...prev,
                teammateDefaultModel: teammateModelDisplayString(model),
              }))
              logEvent('tengu_teammate_default_model_changed', {
                model:
                  model as AnalyticsMetadata_I_VERIFIED_THIS_IS_NOT_CODE_OR_FILEPATHS,
              })
            }}
            onCancel={() => {
              setShowSubmenu(null)
              setTabsHidden(false)
            }}
          />
          <Text dimColor>
            <Byline>
              <KeyboardShortcutHint shortcut="Enter" action="confirm" />
              <ConfigurableShortcutHint
                action="confirm:no"
                context="Confirmation"
                fallback="Esc"
                description="cancel"
              />
            </Byline>
          </Text>
        </>
      ) : showSubmenu === 'ExternalIncludes' ? (
        <>
          <ClaudeMdExternalIncludesDialog
            onDone={() => {
              setShowSubmenu(null)
              setTabsHidden(false)
            }}
            externalIncludes={getExternalClaudeMdIncludes(memoryFiles)}
          />
          <Text dimColor>
            <Byline>
              <KeyboardShortcutHint shortcut="Enter" action="confirm" />
              <ConfigurableShortcutHint
                action="confirm:no"
                context="Confirmation"
                fallback="Esc"
                description="disable external includes"
              />
            </Byline>
          </Text>
        </>
      ) : showSubmenu === 'OutputStyle' ? (
        <>
          <OutputStylePicker
            initialStyle={currentOutputStyle}
            onComplete={style => {
              isDirty.current = true
              setCurrentOutputStyle(style ?? DEFAULT_OUTPUT_STYLE_NAME)
              setShowSubmenu(null)
              setTabsHidden(false)

              // Save to local settings
              updateSettingsForSource('localSettings', {
                outputStyle: style,
              })
              void logEvent('tengu_output_style_changed', {
                style:
                  (style ?? DEFAULT_OUTPUT_STYLE_NAME) as AnalyticsMetadata_I_VERIFIED_THIS_IS_NOT_CODE_OR_FILEPATHS,
                source:
                  'config_panel' as AnalyticsMetadata_I_VERIFIED_THIS_IS_NOT_CODE_OR_FILEPATHS,
                settings_source:
                  'localSettings' as AnalyticsMetadata_I_VERIFIED_THIS_IS_NOT_CODE_OR_FILEPATHS,
              })
            }}
            onCancel={() => {
              setShowSubmenu(null)
              setTabsHidden(false)
            }}
          />
          <Box marginTop={1}>
            <Text dimColor>
              <Byline>
                <KeyboardShortcutHint shortcut="Enter" action="confirm" />
                <ConfigurableShortcutHint
                  action="confirm:no"
                  context="Confirmation"
                  fallback="Esc"
                  description="cancel"
                />
              </Byline>
            </Text>
          </Box>
        </>
      ) : showSubmenu === 'AdvisorPreference' ? (
        <>
          <Dialog
            title="Advisor preference"
            onCancel={() => {
              setShowSubmenu(null)
              setTabsHidden(false)
            }}
            hideInputGuide
            hideBorder
          >
            <Box marginTop={1} flexDirection="column" gap={1}>
              <Text dimColor>
                Controls how proactively Claudium uses the Advisor tool
              </Text>
              <Select
                options={ADVISOR_PREFERENCE_OPTIONS}
                onChange={(value: string) => {
                  isDirty.current = true
                  setCurrentAdvisorPreference(value as AdvisorPreference)
                  setShowSubmenu(null)
                  setTabsHidden(false)
                  // Save to global user settings.
                  updateSettingsForSource('userSettings', {
                    advisorPreference: value,
                  })
                }}
                visibleOptionCount={3}
                defaultValue={currentAdvisorPreference}
              />
            </Box>
          </Dialog>
          <Box marginTop={1}>
            <Text dimColor>
              <Byline>
                <KeyboardShortcutHint shortcut="Enter" action="confirm" />
                <ConfigurableShortcutHint
                  action="confirm:no"
                  context="Confirmation"
                  fallback="Esc"
                  description="cancel"
                />
              </Byline>
            </Text>
          </Box>
        </>
      ) : showSubmenu === 'PlanModePreference' ? (
        <Dialog
          title="Plan mode preference"
          subtitle="Controls how proactively Claudium enters Plan Mode"
          onCancel={() => {
            setShowSubmenu(null)
            setTabsHidden(false)
          }}
          hideBorder
        >
          <Select
            options={PLAN_MODE_PREFERENCE_OPTIONS}
            defaultValue={planModePreference}
            onChange={(value: typeof planModePreference) => {
              if (value !== planModePreference) {
                const { error } = updateSettingsForSource('userSettings', {
                  planModePreference: value,
                })
                if (error) {
                  logError(error)
                  return
                }
                isDirty.current = true
                setSettingsData(getInitialSettings())
              }
              setShowSubmenu(null)
              setTabsHidden(false)
            }}
          />
        </Dialog>
      ) : showSubmenu === 'Language' ? (
        <>
          <LanguagePicker
            initialLanguage={currentLanguage}
            onComplete={language => {
              isDirty.current = true
              setCurrentLanguage(language)
              setShowSubmenu(null)
              setTabsHidden(false)

              // Save to user settings
              updateSettingsForSource('userSettings', {
                language,
              })
              void logEvent('tengu_language_changed', {
                language:
                  (language ?? 'default') as AnalyticsMetadata_I_VERIFIED_THIS_IS_NOT_CODE_OR_FILEPATHS,
                source:
                  'config_panel' as AnalyticsMetadata_I_VERIFIED_THIS_IS_NOT_CODE_OR_FILEPATHS,
              })
            }}
            onCancel={() => {
              setShowSubmenu(null)
              setTabsHidden(false)
            }}
          />
          <Text dimColor>
            <Byline>
              <KeyboardShortcutHint shortcut="Enter" action="confirm" />
              <ConfigurableShortcutHint
                action="confirm:no"
                context="Settings"
                fallback="Esc"
                description="cancel"
              />
            </Byline>
          </Text>
        </>
      ) : showSubmenu === 'DomainRules' ? (
        (() => {
          const userSettings = getSettingsForSource('userSettings')
          const initialLists: DomainRuleLists = {
            searchAllowed: userSettings?.webSearch?.allowedDomains ?? [],
            searchBlocked: userSettings?.webSearch?.blockedDomains ?? [],
            fetchAllow: extractFetchDomains(userSettings?.permissions?.allow),
            fetchDeny: extractFetchDomains(userSettings?.permissions?.deny),
            sandboxAllowed:
              userSettings?.sandbox?.network?.allowedDomains ?? [],
          }
          return (
            <>
              <DomainRulesDialog
                initial={initialLists}
                onComplete={result => {
                  isDirty.current = true
                  const perms = userSettings?.permissions
                  updateSettingsForSource('userSettings', {
                    // Mode decides which settings key the single rule list maps to;
                    // the other key is explicitly deleted. Empty list removes the
                    // domain keys (webSearch itself is kept when effort is set).
                    webSearch:
                      result.search.rules.length === 0
                        ? userSettings?.webSearch?.effort
                          ? {
                              allowedDomains: undefined,
                              blockedDomains: undefined,
                              effort: userSettings.webSearch.effort,
                            }
                          : undefined
                        : result.search.mode === 'allowlist'
                          ? {
                              // Allowlist mode: allowedDomains is the hard ceiling AND
                              // blockedDomains carves out exceptions within it.
                              allowedDomains: result.search.rules,
                              blockedDomains:
                                result.search.exceptions.length > 0
                                  ? result.search.exceptions
                                  : undefined,
                            }
                          : {
                              // Blocklist mode: only blockedDomains — no allowlist.
                              allowedDomains: undefined,
                              blockedDomains: result.search.rules,
                            },
                    // WebFetch(domain:...) rules live in permissions.allow/deny —
                    // the list goes to the side matching the mode; the other side's
                    // WebFetch rules are stripped (non-WebFetch entries preserved).
                    permissions: {
                      ...(perms ?? {}),
                      allow: mergeFetchDomains(
                        perms?.allow,
                        result.fetch.mode === 'allowlist'
                          ? result.fetch.rules
                          : [],
                      ),
                      deny: mergeFetchDomains(
                        perms?.deny,
                        result.fetch.mode === 'blocklist'
                          ? result.fetch.rules
                          : [],
                      ),
                    },
                    sandbox: {
                      ...(userSettings?.sandbox ?? {}),
                      network: {
                        ...(userSettings?.sandbox?.network ?? {}),
                        allowedDomains:
                          result.sandbox.rules.length > 0
                            ? result.sandbox.rules
                            : undefined,
                      },
                    },
                  })
                  setSettingsData(getInitialSettings())
                  setChanges(prev => ({
                    ...prev,
                    'Domain rules': domainRulesSummary(result),
                  }))
                  setShowSubmenu(null)
                  setTabsHidden(false)
                }}
                onCancel={() => {
                  setShowSubmenu(null)
                  setTabsHidden(false)
                }}
              />
            </>
          )
        })()
      ) : showSubmenu === 'AntiRepetitionSettings' ? (
        (() => {
          const effectiveAntiRepetition = settingsData?.antiRepetition
          return (
            <AntiRepetitionSettingsDialog
              initial={effectiveAntiRepetition}
              onComplete={changes => {
                if (Object.keys(changes).length === 0) {
                  setShowSubmenu(null)
                  setTabsHidden(false)
                  return null
                }
                const result = updateSettingsForSource('userSettings', {
                  antiRepetition: changes,
                })
                if (result.error) return result.error
                isDirty.current = true
                setSettingsData(getInitialSettings())
                const effectiveAfterSave = getInitialSettings()?.antiRepetition
                setChanges(prev => ({
                  ...prev,
                  'Anti-Rep': `${
                    effectiveAfterSave?.enabled ??
                    ANTI_REPETITION_DEFAULTS.enabled
                  } · max recoveries: ${
                    effectiveAfterSave?.maxRecoveries ??
                    ANTI_REPETITION_DEFAULTS.maxRecoveries
                  }`,
                }))
                setShowSubmenu(null)
                setTabsHidden(false)
                return null
              }}
              onCancel={() => {
                setShowSubmenu(null)
                setTabsHidden(false)
              }}
            />
          )
        })()
      ) : showSubmenu === 'AntiLoopSettings' ? (
        (() => {
          const effectiveAntiLoop = settingsData?.antiLoop
          return (
            <AntiLoopSettingsDialog
              initial={effectiveAntiLoop}
              onComplete={changes => {
                if (Object.keys(changes).length === 0) {
                  setShowSubmenu(null)
                  setTabsHidden(false)
                  return null
                }
                const result = updateSettingsForSource('userSettings', {
                  antiLoop: changes,
                })
                if (result.error) return result.error
                isDirty.current = true
                setSettingsData(getInitialSettings())
                const effectiveAfterSave = getInitialSettings()?.antiLoop
                setChanges(prev => ({
                  ...prev,
                  'Anti-Loop': `${
                    effectiveAfterSave?.enabled ?? ANTI_LOOP_DEFAULTS.enabled
                  } · thresholds: ${(
                    effectiveAfterSave?.thresholds ?? ANTI_LOOP_DEFAULTS.thresholds
                  ).join(',')}`,
                }))
                setShowSubmenu(null)
                setTabsHidden(false)
                return null
              }}
              onCancel={() => {
                setShowSubmenu(null)
                setTabsHidden(false)
              }}
            />
          )
        })()
      ) : showSubmenu === 'DetailedEffortSettings' ? (
        (() => {
          const userSettings = getSettingsForSource('userSettings')
          return (
            <>
              <DetailedEffortSettingsDialog
                initialWebSearchEffort={userSettings?.webSearch?.effort}
                initialTitleEffort={userSettings?.sessionTitle?.effort}
                onComplete={changes => {
                  const settings: Parameters<
                    typeof updateSettingsForSource
                  >[1] = {}
                  if (changes.webSearch !== undefined) {
                    settings.webSearch = {
                      effort: changes.webSearch ?? undefined,
                    }
                  }
                  if (changes.sessionTitle !== undefined) {
                    settings.sessionTitle = {
                      effort: changes.sessionTitle ?? undefined,
                    }
                  }
                  if (Object.keys(settings).length === 0) {
                    setShowSubmenu(null)
                    setTabsHidden(false)
                    return null
                  }
                  const result = updateSettingsForSource('userSettings', settings)
                  if (result.error) return result.error

                  isDirty.current = true
                  setSettingsData(getInitialSettings())
                  const summary = [
                    changes.webSearch !== undefined
                      ? `WebSearch: ${changes.webSearch ?? 'unset'}`
                      : null,
                    changes.sessionTitle !== undefined
                      ? `Title: ${changes.sessionTitle ?? 'unset'}`
                      : null,
                  ]
                    .filter(Boolean)
                    .join(', ')
                  setChanges(prev => ({
                    ...prev,
                    'Detailed effort settings': summary,
                  }))
                  setShowSubmenu(null)
                  setTabsHidden(false)
                  return null
                }}
                onCancel={() => {
                  setShowSubmenu(null)
                  setTabsHidden(false)
                }}
              />
            </>
          )
        })()
      ) : (
        <Box flexDirection="column" gap={1} marginY={insideModal ? undefined : 1}>
          <SearchBox
            query={searchQuery}
            isFocused={isSearchMode && !headerFocused}
            isTerminalFocused={isTerminalFocused}
            cursorOffset={searchCursorOffset}
            placeholder="Search settings…"
          />
          <Box flexDirection="column">
            {filteredSettingsItems.length === 0 ? (
              <Text dimColor italic>
                No settings match &quot;{searchQuery}&quot;
              </Text>
            ) : (
              <>
                {scrollOffset > 0 && (
                  <Text dimColor>
                    {figures.arrowUp} {scrollOffset} more above
                  </Text>
                )}
                {filteredSettingsItems
                  .slice(scrollOffset, scrollOffset + maxVisible)
                  .map((setting, i) => {
                    const actualIndex = scrollOffset + i
                    const isSelected =
                      actualIndex === selectedIndex &&
                      !headerFocused &&
                      !isSearchMode
                    return (
                      <React.Fragment key={setting.id}>
                        <Box>
                          <Box width={44} overflow="hidden">
                            <Text
                              wrap="truncate-end"
                              color={isSelected ? 'suggestion' : undefined}
                            >
                              {isSelected ? figures.pointer : ' '}{' '}
                              {setting.label}
                            </Text>
                          </Box>
                          <Box key="value">
                            {setting.type === 'boolean' ? (
                              <>
                                <Text
                                  color={isSelected ? 'suggestion' : undefined}
                                >
                                  {setting.value.toString()}
                                </Text>
                                {showThinkingWarning &&
                                  setting.id === 'thinkingEnabled' && (
                                    <Text color="warning">
                                      {' '}
                                      Changing thinking mode mid-conversation
                                      will increase latency and may reduce
                                      quality.
                                    </Text>
                                  )}
                              </>
                            ) : setting.id === 'theme' ? (
                              <Text
                                color={isSelected ? 'suggestion' : undefined}
                              >
                                {THEME_LABELS[setting.value.toString()] ??
                                  setting.value.toString()}
                              </Text>
                            ) : setting.id === 'notifChannel' ? (
                              <Text
                                color={isSelected ? 'suggestion' : undefined}
                              >
                                <NotifChannelLabel
                                  value={setting.value.toString()}
                                />
                              </Text>
                            ) : setting.id === 'defaultPermissionMode' ? (
                              <Text
                                color={isSelected ? 'suggestion' : undefined}
                              >
                                {permissionModeTitle(
                                  setting.value as PermissionMode,
                                )}
                              </Text>
                            ) : (
                              <Text
                                color={isSelected ? 'suggestion' : undefined}
                              >
                                {setting.value.toString()}
                              </Text>
                            )}
                          </Box>
                        </Box>
                      </React.Fragment>
                    )
                  })}
                {scrollOffset + maxVisible < filteredSettingsItems.length && (
                  <Text dimColor>
                    {figures.arrowDown}{' '}
                    {filteredSettingsItems.length - scrollOffset - maxVisible}{' '}
                    more below
                  </Text>
                )}
              </>
            )}
          </Box>
          {headerFocused ? (
            <Text dimColor>
              <Byline>
                <KeyboardShortcutHint shortcut="←/→ tab" action="switch" />
                <KeyboardShortcutHint shortcut="↓" action="return" />
                <ConfigurableShortcutHint
                  action="confirm:no"
                  context="Settings"
                  fallback="Esc"
                  description="close"
                />
              </Byline>
            </Text>
          ) : isSearchMode ? (
            <Text dimColor>
              <Byline>
                <Text>Type to filter</Text>
                <KeyboardShortcutHint shortcut="Enter/↓" action="select" />
                <KeyboardShortcutHint shortcut="↑" action="tabs" />
                <ConfigurableShortcutHint
                  action="confirm:no"
                  context="Settings"
                  fallback="Esc"
                  description="clear"
                />
              </Byline>
            </Text>
          ) : (
            <Text dimColor>
              <Byline>
                <ConfigurableShortcutHint
                  action="select:accept"
                  context="Settings"
                  fallback="Space"
                  description="change"
                />
                <ConfigurableShortcutHint
                  action="settings:close"
                  context="Settings"
                  fallback="Enter"
                  description="save"
                />
                <ConfigurableShortcutHint
                  action="settings:search"
                  context="Settings"
                  fallback="/"
                  description="search"
                />
                <ConfigurableShortcutHint
                  action="confirm:no"
                  context="Settings"
                  fallback="Esc"
                  description="cancel"
                />
              </Byline>
            </Text>
          )}
        </Box>
      )}
    </Box>
  )
}

function teammateModelDisplayString(
  value: string | null | undefined,
): string {
  if (value === undefined || value === null) return "Default (leader's model)"
  return modelDisplayString(value)
}

const THEME_LABELS: Record<string, string> = {
  auto: 'Auto (match terminal)',
  dark: 'Dark mode',
  light: 'Light mode',
  'dark-daltonized': 'Dark mode (colorblind-friendly)',
  'light-daltonized': 'Light mode (colorblind-friendly)',
  'dark-ansi': 'Dark mode (ANSI colors only)',
  'light-ansi': 'Light mode (ANSI colors only)',
}

function NotifChannelLabel({ value }: { value: string }): React.ReactNode {
  switch (value) {
    case 'auto':
      return 'Auto'
    case 'iterm2':
      return (
        <Text>
          iTerm2 <Text dimColor>(OSC 9)</Text>
        </Text>
      )
    case 'terminal_bell':
      return (
        <Text>
          Terminal Bell <Text dimColor>(\a)</Text>
        </Text>
      )
    case 'kitty':
      return (
        <Text>
          Kitty <Text dimColor>(OSC 99)</Text>
        </Text>
      )
    case 'ghostty':
      return (
        <Text>
          Ghostty <Text dimColor>(OSC 777)</Text>
        </Text>
      )
    case 'iterm2_with_bell':
      return 'iTerm2 w/ Bell'
    case 'notifications_disabled':
      return 'Disabled'
    default:
      return value
  }
}