import * as React from 'react'
import { Box, Text, useTheme } from '../../ink.js'
import { getTheme, type Theme } from '../../utils/theme.js'
import { ORIGINIUM } from '../../constants/figures.js'
import {
  getSpinnerAnimation,
  interpolateColor,
  parseRGB,
  toRGBColor,
} from './utils.js'
import type { RGBColor } from './types.js'

const REDUCED_MOTION_GLYPH = ORIGINIUM
const REDUCED_MOTION_CYCLE_MS = 2000 // 2-second cycle: 1s visible, 1s dim
const ERROR_RED = { r: 171, g: 43, b: 63 }

type Props = {
  time: number
  messageColor: keyof Theme
  shimmerColor?: keyof Theme
  stalledIntensity?: number
  reducedMotion?: boolean
}

export function SpinnerGlyph({
  time,
  messageColor,
  shimmerColor,
  stalledIntensity = 0,
  reducedMotion = false,
}: Props): React.ReactNode {
  const [themeName] = useTheme()
  const theme = getTheme(themeName)

  // Reduced motion: slowly flashing originium, no frame animation
  if (reducedMotion) {
    const isDim = Math.floor(time / (REDUCED_MOTION_CYCLE_MS / 2)) % 2 === 1
    return (
      <Box flexWrap="wrap" height={1} width={2}>
        <Text color={messageColor} dimColor={isDim}>
          {REDUCED_MOTION_GLYPH}
        </Text>
      </Box>
    )
  }

  const { glyph, intensity } = getSpinnerAnimation(time)

  const baseColorStr = theme[messageColor]
  const baseRGB = baseColorStr ? parseRGB(baseColorStr) : null

  if (baseRGB) {
    let colorRGB: RGBColor
    if (intensity <= 0.5) {
      // Dim shade → theme color. Light base colors darken toward black; very
      // dark ones (e.g. black text on light themes) lighten toward gray.
      const luma =
        0.299 * baseRGB.r + 0.587 * baseRGB.g + 0.114 * baseRGB.b
      const dimRGB =
        luma < 64
          ? interpolateColor(baseRGB, { r: 255, g: 255, b: 255 }, 0.5)
          : {
              r: Math.round(baseRGB.r * 0.5),
              g: Math.round(baseRGB.g * 0.5),
              b: Math.round(baseRGB.b * 0.5),
            }
      colorRGB = interpolateColor(dimRGB, baseRGB, intensity / 0.5)
    } else {
      // Theme color → shimmer highlight
      const shimmerStr = shimmerColor ? theme[shimmerColor] : undefined
      const shimmerRGB = shimmerStr ? parseRGB(shimmerStr) : null
      colorRGB = shimmerRGB
        ? interpolateColor(baseRGB, shimmerRGB, (intensity - 0.5) / 0.5)
        : baseRGB
    }

    // Smoothly pull the whole glow toward red when stalled
    if (stalledIntensity > 0) {
      colorRGB = interpolateColor(colorRGB, ERROR_RED, stalledIntensity)
    }

    return (
      <Box flexWrap="wrap" height={1} width={2}>
        <Text color={toRGBColor(colorRGB)}>{glyph}</Text>
      </Box>
    )
  }

  // Fallback for ANSI themes: dim the low end of the glow, switch to the
  // semantic error color when stalled past halfway.
  const color = stalledIntensity > 0.5 ? 'error' : messageColor
  return (
    <Box flexWrap="wrap" height={1} width={2}>
      <Text
        color={color}
        dimColor={stalledIntensity === 0 && intensity < 0.3}
      >
        {glyph}
      </Text>
    </Box>
  )
}
