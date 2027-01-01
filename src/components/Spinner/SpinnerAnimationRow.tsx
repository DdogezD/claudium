import figures from 'figures'
import * as React from 'react'
import { useMemo, useRef } from 'react'
import { stringWidth } from '../../ink/stringWidth.js'
import { Box, Text, useAnimationFrame } from '../../ink.js'
import type { InProcessTeammateTaskState } from '../../tasks/InProcessTeammateTask/types.js'
import { formatDuration, formatNumber } from '../../utils/format.js'
import { toInkColor } from '../../utils/ink.js'
import type { Theme } from '../../utils/theme.js'
import { Byline } from '../design-system/Byline.js'
import { GlimmerMessage } from './GlimmerMessage.js'
import { SpinnerGlyph } from './SpinnerGlyph.js'
import type { SpinnerMode } from './types.js'
import { useStalledAnimation } from './useStalledAnimation.js'
import {
  getPulseAmount,
  getReverseSweepGlimmerIndex,
  getSpinnerAnimation,
  getSweepGlimmerIndex,
  getThinkingGlow,
  interpolateColor,
  toRGBColor,
} from './utils.js'

const SEP_WIDTH = stringWidth(' · ')
const THINKING_BARE_WIDTH = stringWidth('thinking')
const SHOW_TOKENS_AFTER_MS = 30_000

// Thinking label glow. Previously lived in a separate ThinkingShimmerText
// component with its own useAnimationFrame(50) — inlined here to reuse our
// existing 50ms clock and eliminate the redundant subscriber.
const THINKING_INACTIVE = { r: 153, g: 153, b: 153 }
const THINKING_INACTIVE_SHIMMER = { r: 205, g: 205, b: 205 }
const THINKING_DELAY_MS = 3000

export type SpinnerAnimationRowProps = {
  // Animation inputs
  mode: SpinnerMode
  reducedMotion: boolean
  hasActiveTools: boolean
  responseLengthRef: React.RefObject<number>

  // Message (stable within a turn)
  message: string
  messageColor: keyof Theme
  shimmerColor: keyof Theme
  overrideColor?: keyof Theme | null

  // Timer refs (stable references)
  loadingStartTimeRef: React.RefObject<number>
  totalPausedMsRef: React.RefObject<number>
  pauseStartTimeRef: React.RefObject<number | null>

  // Display flags
  spinnerSuffix?: string | null
  verbose: boolean
  columns: number

  // Teammate-derived (computed by parent from tasks)
  hasRunningTeammates: boolean
  teammateTokens: number
  foregroundedTeammate: InProcessTeammateTaskState | undefined
  /** Leader's turn has completed. Suppresses stall-red since responseLengthRef/hasActiveTools track leader state only. */
  leaderIsIdle?: boolean

  // Thinking (state owned by parent, mode-dependent)
  thinkingStatus: 'thinking' | number | null
  effortSuffix: string

}

/**
 * The 50ms-animated portion of SpinnerWithVerb. Owns useAnimationFrame(50)
 * and all values derived from the animation clock (frame, glimmer, token
 * counter animation, elapsed-time, stalled intensity, thinking shimmer).
 *
 * The parent SpinnerWithVerb is freed from the 50ms render loop and only
 * re-renders when its props/app state change (~25x/turn instead of ~383x).
 * That keeps the outer Box shells, useAppState selectors, task filtering,
 * and tip/tree subtrees out of the hot animation path.
 */
export function SpinnerAnimationRow({
  mode,
  reducedMotion,
  hasActiveTools,
  responseLengthRef,
  message,
  messageColor,
  shimmerColor,
  overrideColor,
  loadingStartTimeRef,
  totalPausedMsRef,
  pauseStartTimeRef,
  spinnerSuffix,
  verbose,
  columns,
  hasRunningTeammates,
  teammateTokens,
  foregroundedTeammate,
  leaderIsIdle = false,
  thinkingStatus,
  effortSuffix,
}: SpinnerAnimationRowProps): React.ReactNode {
  const [viewportRef, time] = useAnimationFrame(reducedMotion ? null : 50)

  // === Elapsed time (wall-clock, derived from refs each frame) ===
  const now = Date.now()
  const elapsedTimeMs =
    pauseStartTimeRef.current !== null
      ? pauseStartTimeRef.current -
        loadingStartTimeRef.current -
        totalPausedMsRef.current
      : now - loadingStartTimeRef.current - totalPausedMsRef.current

  // Track wall-clock turn start for teammates. While a swarm is running the
  // leader's elapsedTimeMs may jump around (new API calls reset
  // loadingStartTimeRef; pauses freeze it), so we anchor to the earliest
  // derived start seen so far. When no teammates are running this just tracks
  // derivedStart every frame, effectively resetting for the next swarm.
  const derivedStart = now - elapsedTimeMs
  const turnStartRef = useRef(derivedStart)
  if (!hasRunningTeammates || derivedStart < turnStartRef.current) {
    turnStartRef.current = derivedStart
  }

  // === Animation derivations from `time` ===
  const currentResponseLength = responseLengthRef.current

  // Suppress stall detection when leader is idle — responseLengthRef and
  // hasActiveTools both track leader state. When viewing an active teammate
  // while leader is idle, they'd otherwise flag a false stall after 3s.
  // Treating leaderIsIdle like hasActiveTools resets the stall timer.
  const { isStalled, stalledIntensity } = useStalledAnimation(
    time,
    currentResponseLength,
    hasActiveTools || leaderIsIdle,
    reducedMotion,
  )

  // message is stable within a turn; stringWidth is expensive enough (Bun native
  // call per code point) to memoize explicitly across the 50ms loop.
  const glimmerMessageWidth = useMemo(() => stringWidth(message), [message])
  // One glimmer pass per diamond beat, with a mode-specific shape:
  // requesting/thinking sweep L→R, tool-input sweeps R→L, responding ripples.
  const glimmerIndex =
    reducedMotion || isStalled
      ? -100
      : mode === 'tool-input'
        ? getReverseSweepGlimmerIndex(time, glimmerMessageWidth)
        : getSweepGlimmerIndex(time)

  const rippleTime =
    mode === 'responding' && !reducedMotion && !isStalled ? time : null

  const flashOpacity =
    reducedMotion || mode !== 'tool-use'
      ? 0
      : getPulseAmount(getSpinnerAnimation(time).intensity)

  // === Token counter animation (smooth increment, driven by 50ms clock) ===
  const tokenCounterRef = useRef(currentResponseLength)
  if (reducedMotion) {
    tokenCounterRef.current = currentResponseLength
  } else {
    const gap = currentResponseLength - tokenCounterRef.current
    if (gap > 0) {
      let increment
      if (gap < 70) {
        increment = 3
      } else if (gap < 200) {
        increment = Math.max(8, Math.ceil(gap * 0.15))
      } else {
        increment = 50
      }
      tokenCounterRef.current = Math.min(
        tokenCounterRef.current + increment,
        currentResponseLength,
      )
    }
  }
  const displayedResponseLength = tokenCounterRef.current
  const leaderTokens = Math.round(displayedResponseLength / 4)

  const effectiveElapsedMs = hasRunningTeammates
    ? Math.max(elapsedTimeMs, now - turnStartRef.current)
    : elapsedTimeMs
  const timerText = formatDuration(effectiveElapsedMs)
  const timerWidth = stringWidth(timerText)

  // === Token count (leader + teammates, or foregrounded teammate) ===
  const totalTokens =
    foregroundedTeammate && !foregroundedTeammate.isIdle
      ? (foregroundedTeammate.progress?.tokenCount ?? 0)
      : leaderTokens + teammateTokens
  const tokenCount = formatNumber(totalTokens)
  const tokensText = hasRunningTeammates
    ? `${tokenCount} tokens`
    : `${figures.arrowDown} ${tokenCount} tokens`
  const tokensWidth = stringWidth(tokensText)

  // === Thinking text (may shrink to fit) ===
  let thinkingText =
    thinkingStatus === 'thinking'
      ? `thinking${effortSuffix}`
      : typeof thinkingStatus === 'number'
        ? `thought for ${Math.max(1, Math.round(thinkingStatus / 1000))}s`
        : null
  let thinkingWidthValue = thinkingText ? stringWidth(thinkingText) : 0

  // === Progressive width gating ===
  const messageWidth = glimmerMessageWidth + 2
  const sep = SEP_WIDTH

  const wantsThinking = thinkingStatus !== null
  const wantsTimerAndTokens =
    verbose || hasRunningTeammates || effectiveElapsedMs > SHOW_TOKENS_AFTER_MS

  const availableSpace = columns - messageWidth - 5

  let showThinking = wantsThinking && availableSpace > thinkingWidthValue
  if (
    !showThinking &&
    wantsThinking &&
    thinkingStatus === 'thinking' &&
    effortSuffix
  ) {
    if (availableSpace > THINKING_BARE_WIDTH) {
      thinkingText = 'thinking'
      thinkingWidthValue = THINKING_BARE_WIDTH
      showThinking = true
    }
  }
  const usedAfterThinking = showThinking ? thinkingWidthValue + sep : 0

  const showTimer =
    wantsTimerAndTokens && availableSpace > usedAfterThinking + timerWidth
  const usedAfterTimer = usedAfterThinking + (showTimer ? timerWidth + sep : 0)

  const showTokens =
    wantsTimerAndTokens &&
    totalTokens > 0 &&
    availableSpace > usedAfterTimer + tokensWidth


  const thinkingOnly =
    showThinking &&
    thinkingStatus === 'thinking' &&
    !spinnerSuffix &&
    !showTimer &&
    !showTokens &&
    true

  // === Thinking glow (formerly ThinkingShimmerText's own timer) ===
  // Beat-locked: the label blooms as the glimmer sweep leaves the word, then
  // fades back to rest before the next diamond impact.
  const thinkingOpacity =
    time < THINKING_DELAY_MS ? 0 : getThinkingGlow(time)
  const thinkingShimmerColor = toRGBColor(
    interpolateColor(
      THINKING_INACTIVE,
      THINKING_INACTIVE_SHIMMER,
      thinkingOpacity,
    ),
  )

  // === Build status parts ===
  const parts = [
    ...(spinnerSuffix
      ? [
          <Text dimColor key="suffix">
            {spinnerSuffix}
          </Text>,
        ]
      : []),
    ...(showTimer
      ? [
          <Text dimColor key="elapsedTime">
            {timerText}
          </Text>,
        ]
      : []),
    ...(showTokens
      ? [
          <Box flexDirection="row" key="tokens">
            {!hasRunningTeammates && <SpinnerModeGlyph mode={mode} />}
            <Text dimColor>{tokenCount} tokens</Text>
          </Box>,
        ]
      : []),
    ...(showThinking && thinkingText
      ? [
          thinkingStatus === 'thinking' && !reducedMotion ? (
            <Text key="thinking" color={thinkingShimmerColor}>
              {thinkingOnly ? `(${thinkingText})` : thinkingText}
            </Text>
          ) : (
            <Text dimColor key="thinking">
              {thinkingText}
            </Text>
          ),
        ]
      : []),
  ]

  const status =
    foregroundedTeammate && !foregroundedTeammate.isIdle ? (
      <>
        <Text dimColor>(esc to interrupt </Text>
        <Text color={toInkColor(foregroundedTeammate.identity.color)}>
          {foregroundedTeammate.identity.agentName}
        </Text>
        <Text dimColor>)</Text>
      </>
    ) : !foregroundedTeammate && parts.length > 0 ? (
      thinkingOnly ? (
        <Byline>{parts}</Byline>
      ) : (
        <>
          <Text dimColor>(</Text>
          <Byline>{parts}</Byline>
          <Text dimColor>)</Text>
        </>
      )
    ) : null

  return (
    <Box
      ref={viewportRef}
      flexDirection="row"
      flexWrap="wrap"
      marginTop={1}
      width="100%"
    >
      <SpinnerGlyph
        time={time}
        messageColor={messageColor}
        shimmerColor={shimmerColor}
        stalledIntensity={overrideColor ? 0 : stalledIntensity}
        reducedMotion={reducedMotion}
      />
      <GlimmerMessage
        message={message}
        mode={mode}
        messageColor={messageColor}
        glimmerIndex={glimmerIndex}
        rippleTime={rippleTime}
        flashOpacity={flashOpacity}
        shimmerColor={shimmerColor}
        stalledIntensity={overrideColor ? 0 : stalledIntensity}
      />
      {status}
    </Box>
  )
}

function SpinnerModeGlyph({ mode }: { mode: SpinnerMode }): React.ReactNode {
  switch (mode) {
    case 'tool-input':
    case 'tool-use':
    case 'responding':
    case 'thinking':
      return (
        <Box width={2}>
          <Text dimColor>{figures.arrowDown}</Text>
        </Box>
      )
    case 'requesting':
      return (
        <Box width={2}>
          <Text dimColor>{figures.arrowUp}</Text>
        </Box>
      )
  }
}
