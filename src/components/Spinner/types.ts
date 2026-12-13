/**
 * Spinner type definitions.
 */

import type { RGBColor as RGBColorString } from '../../ink/styles.js'

/**
 * The current streaming mode, used to pick glyphs / shimmer behavior.
 * Mirrors the values passed to `setStreamMode` in utils/messages.ts.
 */
export type SpinnerMode =
  | 'requesting'
  | 'responding'
  | 'tool-use'
  | 'tool-input'
  | 'thinking'

/**
 * Object-form RGB color used for interpolation by Spinner/utils.ts.
 * Converted to an `rgb(r,g,b)` string via `toRGBColor` for <Text color>.
 */
export type RGBColor = {
  r: number
  g: number
  b: number
}

/** Re-export the ink string form for convenience where needed. */
export type { RGBColorString }
