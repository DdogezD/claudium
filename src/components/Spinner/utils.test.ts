import { expect, test } from 'bun:test'
import {
  FACET_CYCLE_MS,
  FACET_STEP_MS,
  getFacetSpinnerAnimation,
  getPulseAmount,
  getReverseSweepGlimmerIndex,
  getRippleAmount,
  getSpinnerAnimation,
  getSweepGlimmerIndex,
  getThinkingGlow,
  SPINNER_CYCLE_MS,
} from './utils.js'

test('glyph schedule follows the impact keyframes and wraps each cycle', () => {
  const expected: [number, string][] = [
    [0, '◇'],
    [299, '◇'],
    [300, '◈'],
    [349, '◈'],
    [350, '◆'],
    [449, '◆'],
    [450, '◇'],
    [504, '◇'],
    [505, '◈'],
    [554, '◈'],
    [555, '◆'],
    [649, '◆'],
    [650, '◈'],
    [719, '◈'],
    [720, '◇'],
    [1039, '◇'],
    [1040, '◦'],
    [1094, '◦'],
    [1095, '·'],
    [1244, '·'],
    [1245, '◦'],
    [1299, '◦'],
    [1300, '◇'],
  ]
  expect(SPINNER_CYCLE_MS).toBe(1300)
  for (const [time, glyph] of expected) {
    expect(getSpinnerAnimation(time).glyph).toBe(glyph)
  }
  // Time wraps modulo the cycle length.
  expect(getSpinnerAnimation(SPINNER_CYCLE_MS + 350).glyph).toBe('◆')
  expect(getSpinnerAnimation(SPINNER_CYCLE_MS + 350).intensity).toBeCloseTo(
    getSpinnerAnimation(350).intensity,
  )
})

test('glow intensity hits its keyframes and eases nonlinearly', () => {
  const at = (time: number) => getSpinnerAnimation(time).intensity
  expect(at(0)).toBeCloseTo(0.1)
  expect(at(300)).toBeCloseTo(0.46)
  expect(at(350)).toBe(1)
  expect(at(425)).toBeCloseTo(0.96)
  expect(at(450)).toBeCloseTo(0.56)
  expect(at(505)).toBeCloseTo(0.42)
  expect(at(555)).toBe(1)
  expect(at(600)).toBe(1)
  expect(at(650)).toBeCloseTo(0.7)
  expect(at(720)).toBeCloseTo(0.5)
  expect(at(1040)).toBeCloseTo(0.07)
  expect(at(1095)).toBeCloseTo(0.06)
  expect(at(1170)).toBeCloseTo(0.04)
  expect(at(1245)).toBeCloseTo(0.045)
  expect(at(1300)).toBeCloseTo(0.1)

  // Snap ignition (outExpo): halfway through the 50ms ramp is already near peak.
  // Linear would sit around 0.73 here.
  expect(at(325)).toBeGreaterThan(0.95)
  // Hold then drop (inCubic): at 60% through 425→450 it has barely fallen.
  // Linear would be 0.72.
  expect(at(440)).toBeGreaterThan(0.82)
  // Ember decay (outCubic): halfway through 720→1040 has already dropped fast.
  // Linear would be 0.285.
  expect(at(880)).toBeLessThan(0.15)
})

test('the word glimmer sweeps left-to-right once per diamond beat', () => {
  // Starts offscreen, enters on the first impact, advances one column per
  // 50ms frame, and is fully offscreen again before the next cycle.
  expect(getSweepGlimmerIndex(0)).toBeLessThan(-2)
  expect(getSweepGlimmerIndex(350)).toBe(-1)
  expect(getSweepGlimmerIndex(360)).toBe(0)
  expect(getSweepGlimmerIndex(960)).toBe(12)
  expect(getSweepGlimmerIndex(1010)).toBe(13)
  for (let t = 360; t <= 960; t += 50) {
    expect(getSweepGlimmerIndex(t + 50)).toBe(
      getSweepGlimmerIndex(t) + 1,
    )
  }
  // Phase-locked to the diamond cycle across wraps.
  expect(getSweepGlimmerIndex(SPINNER_CYCLE_MS + 360)).toBe(
    getSweepGlimmerIndex(360),
  )
  expect(getSweepGlimmerIndex(SPINNER_CYCLE_MS * 2 + 1010)).toBe(
    getSweepGlimmerIndex(1010),
  )
})

test('the thinking glow rises as the sweep leaves the word and decays by cycle end', () => {
  expect(getThinkingGlow(0)).toBe(0)
  expect(getThinkingGlow(839)).toBe(0)
  expect(getThinkingGlow(840)).toBe(0)
  expect(getThinkingGlow(920)).toBeCloseTo(0.5)
  expect(getThinkingGlow(1000)).toBe(1)
  expect(getThinkingGlow(1130)).toBeCloseTo(0.25)
  expect(getThinkingGlow(1260)).toBe(0)
  expect(getThinkingGlow(SPINNER_CYCLE_MS + 1000)).toBe(1)
  // The glow peak lands just after the sweep clears the last word column.
  expect(getSweepGlimmerIndex(1000)).toBe(12)
})

test('facet spinner rotates clockwise with a glow breath each revolution', () => {
  expect(FACET_STEP_MS).toBe(120)
  expect(FACET_CYCLE_MS).toBe(480)
  expect(getFacetSpinnerAnimation(0)).toEqual({ glyph: '⬘', breath: 0 })
  expect(getFacetSpinnerAnimation(119).glyph).toBe('⬘')
  expect(getFacetSpinnerAnimation(120).glyph).toBe('⬗')
  expect(getFacetSpinnerAnimation(240).glyph).toBe('⬙')
  expect(getFacetSpinnerAnimation(360).glyph).toBe('⬖')
  expect(getFacetSpinnerAnimation(480).glyph).toBe('⬘')
  expect(getFacetSpinnerAnimation(120).breath).toBeCloseTo(0.5)
  expect(getFacetSpinnerAnimation(240).breath).toBeCloseTo(1)
  expect(getFacetSpinnerAnimation(360).breath).toBeCloseTo(0.5)
  const wrapped = getFacetSpinnerAnimation(FACET_CYCLE_MS + 120)
  expect(wrapped.glyph).toBe('⬗')
  expect(wrapped.breath).toBeCloseTo(0.5)
})

test('tool-input reverse sweep mirrors the forward sweep from the right edge', () => {
  expect(getReverseSweepGlimmerIndex(260, 12)).toBe(13)
  expect(getReverseSweepGlimmerIndex(310, 12)).toBe(12)
  expect(getReverseSweepGlimmerIndex(350, 12)).toBe(12)
  expect(getReverseSweepGlimmerIndex(360, 12)).toBe(11)
  expect(getReverseSweepGlimmerIndex(960, 12)).toBe(-1)
  expect(getReverseSweepGlimmerIndex(1010, 12)).toBe(-2)
  for (let t = 360; t <= 960; t += 50) {
    expect(getReverseSweepGlimmerIndex(t + 50, 12)).toBe(
      getReverseSweepGlimmerIndex(t, 12) - 1,
    )
  }
  // Anchored to the message width so longer labels still sweep end to end.
  expect(getReverseSweepGlimmerIndex(310, 18)).toBe(18)
  expect(getReverseSweepGlimmerIndex(360, 18)).toBe(17)
  expect(getReverseSweepGlimmerIndex(SPINNER_CYCLE_MS + 360, 12)).toBe(11)
})

test('responding ripple peaks on each impact and travels one column per 18ms', () => {
  expect(getRippleAmount(350, 0)).toBeCloseTo(1)
  expect(getRippleAmount(350, 1)).toBeGreaterThan(0.8)
  expect(getRippleAmount(350, 1)).toBeLessThan(1)
  expect(getRippleAmount(350, 8)).toBe(0)
  expect(getRippleAmount(350 + 8 * 18, 8)).toBeCloseTo(1)
  expect(getRippleAmount(555, 0)).toBeCloseTo(1)
  expect(getRippleAmount(555 + 4 * 18, 4)).toBeCloseTo(1)
  expect(getRippleAmount(555 + 240, 0)).toBe(0)
  expect(getRippleAmount(SPINNER_CYCLE_MS + 350, 0)).toBeCloseTo(1)
  // A late column can still be lit after the cycle boundary.
  expect(getRippleAmount(555 + 50 * 18, 50)).toBeCloseTo(1)
})

test('tool-use pulse follows the diamond glow envelope', () => {
  expect(getPulseAmount(0.1)).toBe(0)
  expect(getPulseAmount(0.12)).toBe(0)
  expect(getPulseAmount(0.56)).toBeCloseTo(0.5)
  expect(getPulseAmount(1)).toBe(1)
})
