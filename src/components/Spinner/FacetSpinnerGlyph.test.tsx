import { afterEach, beforeEach, expect, test } from 'bun:test'
import chalk from 'chalk'
import { Writable } from 'node:stream'
import Box from '../../ink/components/Box.js'
import instances from '../../ink/instances.js'
import { renderSync } from '../../ink/root.js'
import { cellAt } from '../../ink/screen.js'
import { FacetSpinnerGlyph } from './FacetSpinnerGlyph.js'

const chalkLevel = chalk.level
beforeEach(() => {
  chalk.level = 3
})
afterEach(() => {
  chalk.level = chalkLevel
})

test('FacetSpinnerGlyph rotates clockwise with a neutral glow breath', async () => {
  const cases = [
    { time: 0, glyph: '⬘', color: '38;2;128;128;128' },
    { time: 120, glyph: '⬗', color: '38;2;192;192;192' },
    { time: 240, glyph: '⬙', color: '38;2;255;255;255' },
    { time: 360, glyph: '⬖', color: '38;2;192;192;192' },
  ]
  const stdout = Object.assign(
    new Writable({
      write(_chunk: unknown, _encoding: unknown, done: () => void) {
        done()
      },
    }),
    { columns: 24, rows: cases.length, isTTY: true },
  ) as unknown as NodeJS.WriteStream
  const app = renderSync(
    <Box flexDirection="column">
      {cases.map(c => (
        <Box key={c.time} flexDirection="row">
          <FacetSpinnerGlyph time={c.time} />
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
    cases.forEach((c, y) => {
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
