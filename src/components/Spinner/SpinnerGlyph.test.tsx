import { afterEach, beforeEach, expect, test } from 'bun:test'
import chalk from 'chalk'
import { Writable } from 'node:stream'
import Box from '../../ink/components/Box.js'
import instances from '../../ink/instances.js'
import { renderSync } from '../../ink/root.js'
import { cellAt } from '../../ink/screen.js'
import { SpinnerGlyph } from './SpinnerGlyph.js'

const chalkLevel = chalk.level
beforeEach(() => {
  chalk.level = 3
})
afterEach(() => {
  chalk.level = chalkLevel
})

type Case = {
  time: number
  messageColor?: 'claude' | 'text'
  shimmerColor?: 'claudeShimmer'
  stalledIntensity?: number
  reducedMotion?: boolean
  glyph: string
  color: string
}

const CASES: Case[] = [
  // Peak of the first glint reaches the dark-theme claudeShimmer highlight.
  {
    time: 350,
    messageColor: 'claude',
    shimmerColor: 'claudeShimmer',
    glyph: '◆',
    color: '38;2;235;159;127',
  },
  // Calm start dims the theme color to half brightness.
  {
    time: 0,
    messageColor: 'claude',
    shimmerColor: 'claudeShimmer',
    glyph: '◇',
    color: '38;2;129;72;53',
  },
  // Ember dot near the end of the exhale.
  {
    time: 1095,
    messageColor: 'claude',
    shimmerColor: 'claudeShimmer',
    glyph: '·',
    color: '38;2;121;67;49',
  },
  // Full stall pulls the glow all the way to the error red.
  {
    time: 350,
    messageColor: 'claude',
    shimmerColor: 'claudeShimmer',
    stalledIntensity: 1,
    glyph: '◆',
    color: '38;2;171;43;63',
  },
  // Reduced motion shows the static originium in the base theme color.
  {
    time: 0,
    messageColor: 'claude',
    shimmerColor: 'claudeShimmer',
    reducedMotion: true,
    glyph: '◆',
    color: '38;2;215;119;87',
  },
  // Neutral text-colored spinners keep the theme text color (dimmed at the
  // calm start) instead of picking up the claude accent.
  {
    time: 0,
    messageColor: 'text',
    glyph: '◇',
    color: '38;2;153;153;153',
  },
  {
    time: 350,
    messageColor: 'text',
    glyph: '◆',
    color: '38;2;255;255;255',
  },
]

test('SpinnerGlyph renders the impact schedule with its glow colors', async () => {
  const stdout = Object.assign(
    new Writable({
      write(_chunk: unknown, _encoding: unknown, done: () => void) {
        done()
      },
    }),
    { columns: 24, rows: CASES.length, isTTY: true },
  ) as unknown as NodeJS.WriteStream

  const app = renderSync(
    <Box flexDirection="column">
      {CASES.map((c, i) => (
        <Box key={i} flexDirection="row">
          <SpinnerGlyph
            time={c.time}
            messageColor={c.messageColor ?? 'claude'}
            shimmerColor={c.shimmerColor}
            stalledIntensity={c.stalledIntensity}
            reducedMotion={c.reducedMotion}
          />
        </Box>
      ))}
    </Box>,
    { stdout, patchConsole: false, exitOnCtrlC: false },
  )

  try {
    await new Promise(resolve => setTimeout(resolve, 50))
    const ink = instances.get(stdout) as unknown as {
      frontFrame: { screen: Parameters<typeof cellAt>[0] }
      stylePool: { get(id: number): Array<{ code: string }> }
    }
    CASES.forEach((c, y) => {
      const cell = cellAt(ink.frontFrame.screen, 0, y)!
      expect(cell.char).toBe(c.glyph)
      const codes = ink.stylePool
        .get(cell.styleId)
        .map(style => style.code)
        .join('')
      expect(codes).toContain(c.color)
    })
  } finally {
    app.unmount()
    instances.delete(stdout)
  }
})
