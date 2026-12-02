import * as React from 'react'
import { useEffect } from 'react'
import { stringWidth } from '../../ink/stringWidth.js'
import { Box, Text } from '../../ink.js'
import { truncate } from '../../utils/format.js'
import { isFullscreenEnvEnabled } from '../../utils/fullscreen.js'
import { formatModelAndBilling, truncatePath } from '../../utils/logoV2Utils.js'
import { OffscreenFreeze } from '../OffscreenFreeze.js'
import { AnimatedClawd } from './AnimatedClawd.js'
import { Clawd } from './Clawd.js'
import {
  GuestPassesUpsell,
  incrementGuestPassesSeenCount,
  useShowGuestPassesUpsell,
} from './GuestPassesUpsell.js'
import {
  incrementOverageCreditUpsellSeenCount,
  OverageCreditUpsell,
  useShowOverageCreditUpsell,
} from './OverageCreditUpsell.js'

type Props = {
  columns: number
  modelLine: string
  version: string
  cwd: string
  billingType: string
  agentName: string | undefined
}

export function CondensedLogo({
  columns,
  modelLine,
  version,
  cwd,
  billingType,
  agentName,
}: Props) {
  const showGuestPassesUpsell = useShowGuestPassesUpsell()
  const showOverageCreditUpsell = useShowOverageCreditUpsell()
  useEffect(() => {
    if (showGuestPassesUpsell) incrementGuestPassesSeenCount()
  }, [showGuestPassesUpsell])
  useEffect(() => {
    if (showOverageCreditUpsell && !showGuestPassesUpsell) {
      incrementOverageCreditUpsellSeenCount()
    }
  }, [showOverageCreditUpsell, showGuestPassesUpsell])

  const textWidth = Math.max(columns - 15, 20)
  const truncatedVersion = truncate(version, Math.max(textWidth - 13, 6))
  const { shouldSplit, truncatedModel, truncatedBilling } = formatModelAndBilling(
    modelLine,
    billingType,
    textWidth,
  )
  const billingLine = shouldSplit ? truncatedBilling : undefined
  const modelRow = shouldSplit ? truncatedModel : `${truncatedModel} · ${truncatedBilling}`
  const cwdAvailableWidth = agentName ? textWidth - 4 - stringWidth(agentName) : textWidth
  const truncatedCwd = truncatePath(cwd, Math.max(cwdAvailableWidth, 10))

  return (
    <OffscreenFreeze refreshKey={billingLine === undefined ? modelRow : `${modelRow}\n${billingLine}`}>
      <Box flexDirection="row" gap={2} alignItems="center">
        {isFullscreenEnvEnabled() ? <AnimatedClawd /> : <Clawd />}
        <Box flexDirection="column">
          <Text>
            <Text bold>Claudium</Text>{' '}
            <Text dimColor>v{truncatedVersion}</Text>
          </Text>
          <Text dimColor>{modelRow}</Text>
          {billingLine !== undefined && <Text dimColor>{billingLine}</Text>}
          <Text dimColor>{agentName ? `@${agentName} · ${truncatedCwd}` : truncatedCwd}</Text>
          {showGuestPassesUpsell && <GuestPassesUpsell />}
          {!showGuestPassesUpsell && showOverageCreditUpsell && (
            <OverageCreditUpsell maxWidth={textWidth} twoLine />
          )}
        </Box>
      </Box>
    </OffscreenFreeze>
  )
}
