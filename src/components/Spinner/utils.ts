import type { RGBColor as RGBColorString } from '../../ink/styles.js'
import type { RGBColor as RGBColorType } from './types.js'

type EasingName =
  | 'linear'
  | 'inQuad'
  | 'outQuad'
  | 'inCubic'
  | 'outCubic'
  | 'outExpo'

const EASINGS: Record<EasingName, (k: number) => number> = {
  linear: k => k,
  inQuad: k => k * k,
  outQuad: k => 1 - (1 - k) ** 2,
  inCubic: k => k ** 3,
  outCubic: k => 1 - (1 - k) ** 3,
  outExpo: k => (k >= 1 ? 1 : 1 - 2 ** (-10 * k)),
}

// Impact timing: a crisp double glint with an accented wake/sleep fade.
// [glyph, durationMs]; the steps sum to SPINNER_CYCLE_MS.
const SPINNER_STEPS: readonly (readonly [glyph: string, ms: number])[] = [
  ['◇', 300],
  ['◈', 50],
  ['◆', 100],
  ['◇', 55],
  ['◈', 50],
  ['◆', 95],
  ['◈', 70],
  ['◇', 320],
  ['◦', 55],
  ['·', 150],
  ['◦', 55],
]

export const SPINNER_CYCLE_MS = 1300

// Standalone loading spinner (<Spinner />): a half-filled diamond rotating
// clockwise through its four facets (top → right → bottom → left), paired with
// a soft neutral glow breathing once per revolution.
export const FACET_FRAMES = ['⬘', '⬗', '⬙', '⬖'] as const
export const FACET_STEP_MS = 120
export const FACET_CYCLE_MS = FACET_STEP_MS * FACET_FRAMES.length

export type FacetSpinnerFrame = {
  glyph: string
  breath: number
}

export function getFacetSpinnerAnimation(timeMs: number): FacetSpinnerFrame {
  const t = Math.max(0, timeMs)
  const glyph =
    FACET_FRAMES[Math.floor(t / FACET_STEP_MS) % FACET_FRAMES.length]!
  const phase = t % FACET_CYCLE_MS
  const breath = (1 - Math.cos((phase / FACET_CYCLE_MS) * Math.PI * 2)) / 2
  return { glyph, breath }
}

// One glimmer pass per diamond beat: a band leaves the left edge as the first
// impact lands (~350ms), sweeps left-to-right at one column per 50ms frame, and
// exits the word around 1000ms. Offsets in columns from the message start.
export const SWEEP_START_MS = 260
export const SWEEP_STEP_MS = 50
const SWEEP_START_OFFSET = -2

export function getSweepGlimmerIndex(timeMs: number): number {
  const k = ((timeMs % SPINNER_CYCLE_MS) + SPINNER_CYCLE_MS) % SPINNER_CYCLE_MS
  return SWEEP_START_OFFSET + Math.floor((k - SWEEP_START_MS) / SWEEP_STEP_MS)
}

// Reverse sweep for tool-input: enters at the right edge of the message and
// moves left one column per 50ms frame on the same beat.
export function getReverseSweepGlimmerIndex(
  timeMs: number,
  messageWidth: number,
): number {
  const k = ((timeMs % SPINNER_CYCLE_MS) + SPINNER_CYCLE_MS) % SPINNER_CYCLE_MS
  return messageWidth + 1 - Math.floor((k - SWEEP_START_MS) / SWEEP_STEP_MS)
}

// Thinking label glow that picks up as the sweep leaves the word: rises from
// 840ms, peaks at 1000ms, and decays to rest by 1260ms.
export const THINKING_GLOW_START_MS = 840
export const THINKING_GLOW_PEAK_MS = 1000
export const THINKING_GLOW_END_MS = 1260

function smoothstep(x: number): number {
  const k = Math.min(1, Math.max(0, x))
  return k * k * (3 - 2 * k)
}

// Responding ripple: each diamond impact launches a wave across the message at
// 18ms per column (70ms rise, 240ms quadratic fall).
export const RIPPLE_DELAY_MS = 18
const RIPPLE_RISE_MS = 70
const RIPPLE_FALL_MS = 240
const RIPPLE_IMPACT_OFFSETS_MS = [350, 555] as const

function rippleKernel(dt: number): number {
  if (dt <= -RIPPLE_RISE_MS || dt >= RIPPLE_FALL_MS) return 0
  if (dt <= 0) return smoothstep((dt + RIPPLE_RISE_MS) / RIPPLE_RISE_MS)
  return (1 - dt / RIPPLE_FALL_MS) ** 2
}

export function getRippleAmount(timeMs: number, column: number): number {
  const delay = column * RIPPLE_DELAY_MS
  let amount = 0
  for (const impact of RIPPLE_IMPACT_OFFSETS_MS) {
    const t = timeMs - delay - impact
    const cycle = Math.floor(t / SPINNER_CYCLE_MS)
    for (const base of [cycle - 1, cycle, cycle + 1]) {
      amount = Math.max(amount, rippleKernel(t - base * SPINNER_CYCLE_MS))
    }
  }
  return amount
}

// Tool-use text pulse: the whole word follows the diamond glow envelope.
export function getPulseAmount(intensity: number): number {
  return smoothstep((intensity - 0.12) / 0.88)
}

export function getThinkingGlow(timeMs: number): number {
  const k = ((timeMs % SPINNER_CYCLE_MS) + SPINNER_CYCLE_MS) % SPINNER_CYCLE_MS
  if (k <= THINKING_GLOW_START_MS || k >= THINKING_GLOW_END_MS) return 0
  if (k <= THINKING_GLOW_PEAK_MS) {
    return smoothstep(
      (k - THINKING_GLOW_START_MS) /
        (THINKING_GLOW_PEAK_MS - THINKING_GLOW_START_MS),
    )
  }
  return (
    1 -
    (k - THINKING_GLOW_PEAK_MS) /
      (THINKING_GLOW_END_MS - THINKING_GLOW_PEAK_MS)
  ) ** 2
}

// Glow intensity keyframes [timeMs, intensity, easing?]. The easing shapes the
// segment ENDING at the key (default linear). 0 = dim shade, 0.5 = theme color,
// 1 = shimmer highlight. Nonlinear curves give ignition a snap (outExpo), hold
// the flash before dropping (inCubic), and settle the ember tail fast-then-slow
// (outCubic).
const GLOW_KEYS: readonly (readonly [
  time: number,
  intensity: number,
  easing?: EasingName,
])[] = [
  [0, 0.1],
  [300, 0.46, 'inQuad'],
  [350, 1, 'outExpo'],
  [425, 0.96],
  [450, 0.56, 'inCubic'],
  [505, 0.42],
  [555, 1, 'outExpo'],
  [600, 1],
  [650, 0.7, 'inQuad'],
  [720, 0.5],
  [1040, 0.07, 'outCubic'],
  [1095, 0.06],
  [1170, 0.04, 'outQuad'],
  [1245, 0.045],
  [1300, 0.1, 'inQuad'],
]

export type SpinnerAnimationFrame = {
  glyph: string
  intensity: number
}

export function getSpinnerAnimation(timeMs: number): SpinnerAnimationFrame {
  const k = ((timeMs % SPINNER_CYCLE_MS) + SPINNER_CYCLE_MS) % SPINNER_CYCLE_MS

  let glyph = SPINNER_STEPS[SPINNER_STEPS.length - 1]![0]
  let stepStart = 0
  for (const [stepGlyph, ms] of SPINNER_STEPS) {
    if (k < stepStart + ms) {
      glyph = stepGlyph
      break
    }
    stepStart += ms
  }

  let intensity = GLOW_KEYS[GLOW_KEYS.length - 1]![1]
  let prevTime = 0
  let prevValue = GLOW_KEYS[0]![1]
  for (let i = 1; i < GLOW_KEYS.length; i++) {
    const [time, value, easing = 'linear'] = GLOW_KEYS[i]!
    if (k <= time) {
      const progress = Math.min(
        1,
        Math.max(0, (k - prevTime) / (time - prevTime || 1)),
      )
      intensity = prevValue + (value - prevValue) * EASINGS[easing](progress)
      break
    }
    prevTime = time
    prevValue = value
  }

  return { glyph, intensity }
}

// Interpolate between two RGB colors
export function interpolateColor(
  color1: RGBColorType,
  color2: RGBColorType,
  t: number, // 0 to 1
): RGBColorType {
  return {
    r: Math.round(color1.r + (color2.r - color1.r) * t),
    g: Math.round(color1.g + (color2.g - color1.g) * t),
    b: Math.round(color1.b + (color2.b - color1.b) * t),
  }
}

// Convert RGB object to rgb() color string for Text component
export function toRGBColor(color: RGBColorType): RGBColorString {
  return `rgb(${color.r},${color.g},${color.b})`
}

const RGB_CACHE = new Map<string, RGBColorType | null>()

export function parseRGB(colorStr: string): RGBColorType | null {
  const cached = RGB_CACHE.get(colorStr)
  if (cached !== undefined) return cached

  const match = colorStr.match(/rgb\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*\)/)
  const result = match
    ? {
        r: parseInt(match[1]!, 10),
        g: parseInt(match[2]!, 10),
        b: parseInt(match[3]!, 10),
      }
    : null
  RGB_CACHE.set(colorStr, result)
  return result
}
