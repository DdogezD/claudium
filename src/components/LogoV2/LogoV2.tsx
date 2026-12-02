import { feature } from 'bun:bundle'
import * as React from 'react'
import { useEffect, useState } from 'react'
import { useMainLoopModel } from '../../hooks/useMainLoopModel.js'
import { useTerminalSize } from '../../hooks/useTerminalSize.js'
import { stringWidth } from '../../ink/stringWidth.js'
import { Box, color, Text, useTheme } from '../../ink.js'
import { shouldShowProjectOnboarding } from '../../projectOnboardingState.js'
import { type AppState, useAppState } from '../../state/AppState.js'
import { getAdvisorModel } from '../../utils/advisor.js'
import { getGlobalConfig, saveGlobalConfig } from '../../utils/config.js'
import { getDebugLogPath, isDebugMode, isDebugToStdErr } from '../../utils/debug.js'
import { type EffortValue, resolveAppliedEffort } from '../../utils/effort.js'
import { isEnvTruthy } from '../../utils/envUtils.js'
import { truncate } from '../../utils/format.js'
import {
  calculateLayoutDimensions,
  formatWelcomeMessage,
  getLayoutMode,
  getLogoDisplayData,
  type LayoutMode,
  truncatePath,
} from '../../utils/logoV2Utils.js'
import { renderModelSetting } from '../../utils/model/model.js'
import { checkForReleaseNotesSync } from '../../utils/releaseNotes.js'
import { SandboxManager } from '../../utils/sandbox/sandbox-adapter.js'
import { OffscreenFreeze } from '../OffscreenFreeze.js'
import { Clawd } from './Clawd.js'
import { CondensedLogo } from './CondensedLogo.js'
import { EmergencyTip } from './EmergencyTip.js'
import { Opus1mMergeNotice } from './Opus1mMergeNotice.js'
import { VoiceModeNotice } from './VoiceModeNotice.js'

// Conditional require so ChannelsNotice.tsx tree-shakes when both flags are
// false. A module-scope helper component inside a feature() ternary does NOT
// tree-shake (docs/feature-gating.md); the require pattern eliminates the
// whole file. VoiceModeNotice uses the unsafe helper pattern but VOICE_MODE
// is external: true so it's moot there.
/* eslint-disable @typescript-eslint/no-require-imports */
const ChannelsNoticeModule = feature('KAIROS') || feature('KAIROS_CHANNELS')
  ? require('./ChannelsNotice.js') as typeof import('./ChannelsNotice.js')
  : null
/* eslint-enable @typescript-eslint/no-require-imports */

export function LogoV2() {
  const { columns } = useTerminalSize()
  const model = useMainLoopModel()
  const effortValue = useAppState((s: AppState) => s.effortValue)
  const agent = useAppState((s: AppState) => s.agent)
  const settings: AppState['settings'] = useAppState((s: AppState) => s.settings)
  const modelProfiles = settings.modelProfiles ?? {}
  const mainLabel = formatModelWithEffort(
    renderModelSetting(model),
    resolveAppliedEffort(model, effortValue, { modelProfiles }),
  )
  const advisorModel = getAdvisorModel(modelProfiles)
  const advisorSuffix = advisorModel
    ? ` · ${formatModelWithEffort(
        advisorModel,
        resolveAppliedEffort(advisorModel, undefined, { scope: 'advisor', modelProfiles }),
      )}`
    : ''

  const { version, cwd, billingType, agentName: configuredAgent } = getLogoDisplayData()
  const agentName = agent ?? configuredAgent
  const { oauthAccount, numStartups, lastReleaseNotesSeen } = getGlobalConfig()
  const [showOnboarding] = useState(shouldShowProjectOnboarding)
  const [showSandboxStatus] = useState(() => SandboxManager.isSandboxingEnabled())
  const [announcement] = useState(() => {
    const announcements = settings.companyAnnouncements
    if (!announcements?.length) return undefined
    return numStartups === 1
      ? announcements[0]
      : announcements[Math.floor(Math.random() * announcements.length)]
  })
  const { hasReleaseNotes } = checkForReleaseNotesSync()
  useEffect(() => {
    if (lastReleaseNotesSeen === MACRO.VERSION) return
    saveGlobalConfig(current => current.lastReleaseNotesSeen === MACRO.VERSION
      ? current
      : { ...current, lastReleaseNotesSeen: MACRO.VERSION },
    )
  }, [lastReleaseNotesSeen])

  const layout = hasReleaseNotes || showOnboarding || isEnvTruthy(process.env.CLAUDE_CODE_FORCE_FULL_LOGO)
    ? getLayoutMode(columns)
    : 'condensed'
  const tmuxSession = process.env.CLAUDE_CODE_TMUX_SESSION
  return (
    <>
      {layout === 'condensed' ? (
        <CondensedLogo
          columns={columns}
          modelLine={mainLabel + advisorSuffix}
          version={version}
          cwd={cwd}
          billingType={billingType}
          agentName={agentName}
        />
      ) : (
        <FullLogo
          layout={layout}
          columns={columns}
          mainLabel={mainLabel}
          advisorSuffix={advisorSuffix}
          username={oauthAccount?.displayName ?? ''}
          cwd={cwd}
          agentName={agentName}
        />
      )}
      <VoiceModeNotice />
      <Opus1mMergeNotice />
      {ChannelsNoticeModule && <ChannelsNoticeModule.ChannelsNotice />}
      {layout !== 'compact' && (
        <>
          {isDebugMode() && (
            <Box paddingLeft={2} flexDirection="column">
              <Text color="warning">Debug mode enabled</Text>
              <Text dimColor>Logging to: {isDebugToStdErr() ? 'stderr' : getDebugLogPath()}</Text>
            </Box>
          )}
          <EmergencyTip />
          {tmuxSession && (
            <Box paddingLeft={2} flexDirection="column">
              <Text dimColor>tmux session: {tmuxSession}</Text>
              <Text dimColor>
                {process.env.CLAUDE_CODE_TMUX_PREFIX_CONFLICTS
                  ? `Detach: ${process.env.CLAUDE_CODE_TMUX_PREFIX} ${process.env.CLAUDE_CODE_TMUX_PREFIX} d (press prefix twice - Claudium uses ${process.env.CLAUDE_CODE_TMUX_PREFIX})`
                  : `Detach: ${process.env.CLAUDE_CODE_TMUX_PREFIX} d`}
              </Text>
            </Box>
          )}
          {announcement && (
            <Box paddingLeft={2} flexDirection="column">
              {!process.env.IS_DEMO && oauthAccount?.organizationName && (
                <Text dimColor>Message from {oauthAccount.organizationName}:</Text>
              )}
              <Text>{announcement}</Text>
            </Box>
          )}
        </>
      )}
      {layout !== 'condensed' && showSandboxStatus && (
        <Box
          flexDirection="column"
          marginTop={layout === 'compact' ? 1 : undefined}
          paddingLeft={layout === 'horizontal' ? 2 : undefined}
        >
          <Text color="warning">Your bash commands will be sandboxed. Disable with /sandbox.</Text>
        </Box>
      )}
    </>
  )
}

function formatModelWithEffort(modelName: string, effort: EffortValue | undefined): string {
  return effort === undefined ? modelName : `${modelName}(${effort})`
}

function FullLogo({
  layout,
  columns,
  mainLabel,
  advisorSuffix,
  username,
  cwd,
  agentName,
}: {
  layout: LayoutMode
  columns: number
  mainLabel: string
  advisorSuffix: string
  username: string
  cwd: string
  agentName: string | undefined
}) {
  const [userTheme] = useTheme()
  const accent = color('startupAccent', userTheme)
  const { leftWidth, rightWidth } = calculateLayoutDimensions(columns, layout, 22)
  const compact = layout === 'compact'
  const modelWidth = Math.max(compact ? columns - 4 : rightWidth - 2, 30)
  const modelLine = truncate(mainLabel, modelWidth) + advisorSuffix
  const pathWidth = compact ? columns - 4 : modelWidth
  const cwdAvailableWidth = agentName ? pathWidth - 4 - stringWidth(agentName) : pathWidth
  const truncatedCwd = truncatePath(cwd, Math.max(cwdAvailableWidth, 10))
  const cwdLine = agentName ? `@${agentName} · ${truncatedCwd}` : truncatedCwd
  let welcomeMessage = formatWelcomeMessage(username)
  if (compact && stringWidth(welcomeMessage) > columns - 4) {
    welcomeMessage = formatWelcomeMessage(null)
  }

  return (
    <OffscreenFreeze refreshKey={modelLine}>
      {compact ? (
        <Box
          flexDirection="column"
          borderStyle="round"
          borderColor="startupAccent"
          borderText={{ content: accent(' Claudium '), position: 'top', align: 'start', offset: 1 }}
          paddingX={1}
          paddingY={1}
          alignItems="center"
          width={columns}
        >
          <Text bold>{welcomeMessage}</Text>
          <Box marginY={1}><Clawd /></Box>
          <Text dimColor>{modelLine}</Text>
          <Text dimColor>{cwdLine}</Text>
        </Box>
      ) : (
        <Box
          flexDirection="column"
          borderStyle="round"
          borderColor="startupAccent"
          borderText={{ content: ` ${accent('Claudium')} `, position: 'top', align: 'start', offset: 3 }}
        >
          <Box flexDirection="row" paddingX={1} gap={1}>
            <Box flexDirection="column" width={leftWidth} justifyContent="flex-start" alignItems="center" minHeight={6} paddingTop={2}>
              <Clawd />
            </Box>
            <Box height="100%" borderStyle="single" borderColor="startupAccent" borderDimColor borderTop={false} borderBottom={false} borderLeft={false} />
            <Box flexDirection="column" width={rightWidth} justifyContent="space-between" minHeight={6} paddingLeft={2}>
              <Box marginTop={1}><Text bold>{welcomeMessage}</Text></Box>
              <Box marginBottom={1}>
                <Box flexDirection="column" alignItems="flex-start">
                  <Text dimColor>{modelLine}</Text>
                  <Text dimColor>{cwdLine}</Text>
                </Box>
              </Box>
            </Box>
          </Box>
        </Box>
      )}
    </OffscreenFreeze>
  )
}
