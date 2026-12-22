import { expect, test } from 'bun:test'
import { PassThrough, Writable } from 'node:stream'
import React from 'react'
import instances from './instances.js'
import reconciler from './reconciler.js'
import { renderSync } from './root.js'
import { Text } from '../ink.js'
import { ENTER_ALT_SCREEN, EXIT_ALT_SCREEN } from './termio/dec.js'

async function tick(): Promise<void> {
  await new Promise(resolve => setTimeout(resolve, 0))
}

test('suspendTerminal exits the alt screen, pauses renders, and SIGCONT re-enters', async () => {
  let writes: string[] = []
  const stdout = Object.assign(
    new Writable({
      write(chunk, _encoding, done) {
        writes.push(chunk.toString())
        done()
      },
    }),
    { columns: 80, rows: 24, isTTY: true },
  ) as NodeJS.WriteStream
  const stdin = new PassThrough() as unknown as NodeJS.ReadStream
  Object.assign(stdin, { isTTY: false })

  let setLabel: (label: string) => void = () => {}
  function Probe() {
    const [label, set] = React.useState('one')
    setLabel = set
    return <Text>{label}</Text>
  }

  const app = renderSync(<Probe />, {
    stdout,
    stdin,
    patchConsole: false,
    exitOnCtrlC: false,
  })
  try {
    await tick()
    const ink = instances.get(stdout)
    expect(ink).toBeDefined()
    ink!.setAltScreenActive(true, true)
    await tick()
    writes = []

    ink!.suspendTerminal()
    expect(writes.join('')).toBe(EXIT_ALT_SCREEN)

    // Renders requested while suspended must not touch the main buffer.
    writes = []
    reconciler.flushSyncFromReconciler(() => setLabel('hidden'))
    await tick()
    expect(writes.join('')).toBe('')

    // SIGCONT: Ink re-enters the alt screen; the next render paints again.
    process.emit('SIGCONT' as never)
    const resumed = writes.join('')
    expect(resumed).toContain(ENTER_ALT_SCREEN)

    writes = []
    reconciler.flushSyncFromReconciler(() => setLabel('three'))
    await tick()
    expect(writes.join('')).toContain('three')
  } finally {
    stdout.isTTY = false
    app.unmount()
  }
})
