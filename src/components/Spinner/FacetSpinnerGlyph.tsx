import * as React from 'react'
import { Box, Text, useTheme } from '../../ink.js'
import { getTheme } from '../../utils/theme.js'
import {
  getFacetSpinnerAnimation,
  interpolateColor,
  parseRGB,
  toRGBColor,
} from './utils.js'

type Props = {
  time: number
}

const WHITE = { r: 255, g: 255, b: 255 }

/**
 * Standalone loading spinner glyph: a rotating half-filled diamond with a
 * neutral glow that breathes once per revolution. Uses the terminal text
 * color (never the claude accent) to fit dialogs and menus.
 */
export function FacetSpinnerGlyph({ time }: Props): React.ReactNode {
  const [themeName] = useTheme()
  const theme = getTheme(themeName)
  const { glyph, breath } = getFacetSpinnerAnimation(time)

  const baseColorStr = theme.text
  const baseRGB = baseColorStr ? parseRGB(baseColorStr) : null

  if (baseRGB) {
    const luma =
      0.299 * baseRGB.r + 0.587 * baseRGB.g + 0.114 * baseRGB.b
    const dimRGB =
      luma < 64
        ? interpolateColor(baseRGB, WHITE, 0.5)
        : {
            r: Math.round(baseRGB.r * 0.5),
            g: Math.round(baseRGB.g * 0.5),
            b: Math.round(baseRGB.b * 0.5),
          }
    const colorRGB = interpolateColor(dimRGB, baseRGB, breath)
    return (
      <Box flexWrap="wrap" height={1} width={2}>
        <Text color={toRGBColor(colorRGB)}>{glyph}</Text>
      </Box>
    )
  }

  return (
    <Box flexWrap="wrap" height={1} width={2}>
      <Text color="text" dimColor={breath < 0.5}>
        {glyph}
      </Text>
    </Box>
  )
}
