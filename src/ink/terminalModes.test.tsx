import { expect, test } from 'bun:test'
import { PassThrough, Writable } from 'node:stream'
import React from 'react'
import instances from './instances.js'
import { renderSync } from './root.js'
import { Text } from '../ink.js'
import {
  DISABLE_MOUSE_TRACKING,
  DFE,
  EFE,
  ENABLE_MOUSE_TRACKING,
} from './termio/dec.js'

async function tick(): Promise<void> {
  await new Promise(resolve => setTimeout(resolve, 0))
}

function makeStreams(writes: string[]) {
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
  return { stdout, stdin }
}

test('suspendTerminalModes disables mouse/focus; resume restores them (fullscreen)', async () => {
  const writes: string[] = []
  const { stdout, stdin } = makeStreams(writes)
  const app = renderSync(<Text>hello</Text>, {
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
    writes.length = 0

    ink!.suspendTerminalModes()
    const suspended = writes.join('')
    expect(suspended).toContain(DISABLE_MOUSE_TRACKING)
    expect(suspended).toContain(DFE)

    writes.length = 0
    ink!.resumeTerminalModes()
    const resumed = writes.join('')
    expect(resumed).toContain(ENABLE_MOUSE_TRACKING)
    expect(resumed).toContain(EFE)
  } finally {
    stdout.isTTY = false
    app.unmount()
  }
})

test('resumeTerminalModes only re-enables mouse tracking when it was active', async () => {
  const writes: string[] = []
  const { stdout, stdin } = makeStreams(writes)
  const app = renderSync(<Text>hello</Text>, {
    stdout,
    stdin,
    patchConsole: false,
    exitOnCtrlC: false,
  })
  try {
    await tick()
    const ink = instances.get(stdout)
    expect(ink).toBeDefined()

    writes.length = 0
    ink!.suspendTerminalModes()
    expect(writes.join('')).toContain(DISABLE_MOUSE_TRACKING)

    writes.length = 0
    ink!.resumeTerminalModes()
    const resumed = writes.join('')
    expect(resumed).not.toContain(ENABLE_MOUSE_TRACKING)
    expect(resumed).toContain(EFE)
  } finally {
    stdout.isTTY = false
    app.unmount()
  }
})
