/**
 * Cursor position within a rendered frame's screen buffer.
 *
 * `x` is the 0-indexed display column, `y` the 0-indexed row. `visible`
 * controls whether the hardware cursor is shown at this position (ignored in
 * alt-screen where the cursor is always parked/hidden).
 */
export type Cursor = {
  x: number
  y: number
  visible: boolean
}
