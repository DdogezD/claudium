import { afterEach, beforeEach, expect, test } from 'bun:test'
import chalk from 'chalk'
import { Writable } from 'node:stream'
import Box from '../../ink/components/Box.js'
import instances from '../../ink/instances.js'
import { renderSync } from '../../ink/root.js'
import { cellAt } from '../../ink/screen.js'
import { GlimmerMessage } from './GlimmerMessage.js'

const chalkLevel = chalk.level
beforeEach(() => {
  chalk.level = 3
})
afterEach(() => {
  chalk.level = chalkLevel
})

test('responding mode renders the ripple as a per-column color wave', async () => {
  const message = 'Pollinating…'
  const stdout = Object.assign(
    new Writable({
      write(_chunk: unknown, _encoding: unknown, done: () => void) {
        done()
      },
    }),
    { columns: 40, rows: 2, isTTY: true },
  ) as unknown as NodeJS.WriteStream
  const app = renderSync(
    <Box>
      <GlimmerMessage
        message={message}
        mode="responding"
        messageColor="claude"
        glimmerIndex={-100}
        rippleTime={350}
        flashOpacity={0}
        shimmerColor="claudeShimmer"
      />
    </Box>,
    { stdout, patchConsole: false, exitOnCtrlC: false },
  )
  try {
    await new Promise(resolve => setTimeout(resolve, 50))
    const ink = instances.get(stdout) as unknown as {
      frontFrame: { screen: Parameters<typeof cellAt>[0] }
      stylePool: { get(id: number): Array<{ code: string }> }
    }
    const codesAt = (x: number) => {
      const cell = cellAt(ink.frontFrame.screen, x, 0)!
      return (
        cell.char +
        ':' +
        ink.stylePool
          .get(cell.styleId)
          .map(style => style.code)
          .join('')
      )
    }
    // Impact peak on the first column, later columns still at rest.
    expect(codesAt(0)).toContain('38;2;235;159;127')
    expect(codesAt(message.length - 1)).toContain('38;2;215;119;87')
  } finally {
    app.unmount()
    instances.delete(stdout)
  }
})
