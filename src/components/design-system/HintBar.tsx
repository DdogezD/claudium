import React, { useState } from 'react'
import { Box, Text } from '../../ink.js'
import ThemedText, { HintBarStyleContext } from './ThemedText.js'

type HintTextProps = {
  children: React.ReactNode
  /** When set, renders as a clickable hint (hover brightens). */
  onClick?: () => void
  wrap?: 'wrap' | 'truncate-end'
}

/**
 * A single dim key-hint text node. With `onClick` it becomes a button in
 * fullscreen mouse mode: hover brightens, click fires the action. Underline
 * is reserved for links, so hover does not underline.
 * Must be rendered as a top-level node (inside a Box, not nested in a Text)
 * so Ink's hit-test can find its rect.
 */
export function HintText({
  children,
  onClick,
  wrap = 'truncate-end',
}: HintTextProps): React.ReactNode {
  const [hover, setHover] = useState(false)
  return (
    <ThemedText
      dimColor={onClick ? !hover : true}
      wrap={wrap}
      onClick={onClick ? () => onClick() : undefined}
      onMouseEnter={onClick ? () => setHover(true) : undefined}
      onMouseLeave={onClick ? () => setHover(false) : undefined}
    >
      {children}
    </ThemedText>
  )
}

type HintBarProps = {
  children: React.ReactNode
  /** Render dim (default true). Children can override per-hint (e.g. hover). */
  dim?: boolean
  /** Render italic (default false; dialog guides pass true). */
  italic?: boolean
  /** Top margin rows. */
  marginTop?: number
}

/**
 * Shared key-hint bar used by dialog input guides. Scopes dim/italic styling
 * through HintBarStyleContext instead of wrapping children in one <Text>, so
 * each hint stays its own top-level text node and can carry an onClick in
 * fullscreen mouse mode. (A nested <Text> collapses to an ink-virtual-text
 * node with no layout rect, leaving clicks to hit the wrapping text instead of
 * the individual hint.)
 */
export function HintBar({
  children,
  dim = true,
  italic = false,
  marginTop,
}: HintBarProps): React.ReactNode {
  return (
    <HintBarStyleContext.Provider value={{ dim, italic }}>
      <Box marginTop={marginTop} flexDirection="row" flexWrap="wrap">
        {children}
      </Box>
    </HintBarStyleContext.Provider>
  )
}

type HintRowProps = {
  /** Hint nodes in display order, separated by " · ". */
  parts: React.ReactNode[]
  /** Shrink the row to fit the available width, clipping the tail. Default 1. */
  flexShrink?: number
  /** Pin to one row (footer). Omit to let the row grow naturally. */
  height?: number
}

/**
 * Footer hint strip. Each part is its own flexShrink=0 node so a clickable
 * hint keeps a real rect for hit-testing (a single wrapping <Text> would
 * collapse everything to ink-virtual-text). When the row overflows the
 * available width the tail is clipped.
 */
export function HintRow({
  parts,
  flexShrink = 1,
  height,
}: HintRowProps): React.ReactNode {
  return (
    <Box
      flexShrink={flexShrink}
      flexDirection="row"
      height={height}
      overflow="hidden"
    >
      <HintBarStyleContext.Provider value={{ dim: true, italic: false }}>
        {parts.map((part, i) => (
          <Box key={i} flexShrink={0} flexDirection="row">
            {i > 0 && <Text dimColor> · </Text>}
            {part}
          </Box>
        ))}
      </HintBarStyleContext.Provider>
    </Box>
  )
}
