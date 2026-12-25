import { expect, test } from 'bun:test'
import { PassThrough, Writable } from 'node:stream'
import React, { useState } from 'react'
import { Text, useInput } from '../ink.js'
import { renderSync } from '../ink/root.js'
import { AppStoreContext, getDefaultAppState } from '../state/AppState.js'
import { createStore } from '../state/store.js'
import { useTextInput } from './useTextInput.js'

function makeStdout(): NodeJS.WriteStream {
  return Object.assign(
    new Writable({
      write(_c: unknown, _e: unknown, done: () => void) {
        done()
      },
    }),
    { columns: 80, rows: 24, isTTY: true },
  ) as unknown as NodeJS.WriteStream
}

function makeStdin(): NodeJS.ReadStream {
  const stdin = new PassThrough() as unknown as NodeJS.ReadStream
  Object.assign(stdin, {
    isTTY: true,
    isRaw: false,
    setRawMode: () => {},
    ref: () => {},
    unref: () => {},
  })
  return stdin
}

type Snapshot = { value: string; offset: number }

function Harness({
  initial,
  snapshot,
}: {
  initial: string
  snapshot: (s: Snapshot) => void
}): React.ReactNode {
  const [value, setValue] = useState(initial)
  const [offset, setOffset] = useState(initial.length)
  const state = useTextInput({
    value,
    onChange: setValue,
    cursorChar: ' ',
    invert: t => t,
    themeText: t => t,
    columns: 80,
    externalOffset: offset,
    onOffsetChange: setOffset,
  })
  snapshot({ value, offset })
  useInput(state.onInput, { isActive: true })
  return <Text>{state.renderedValue}</Text>
}

// A held arrow key arrives as several escape sequences in one stdin chunk.
// Ink dispatches the whole chunk inside a single discreteUpdates batch before
// React commits, so every key in the batch sees the same stale render-time
// cursor unless the handler threads the moved cursor through. Without that,
// five ← move the caret one cell and the next typed character lands at the
// wrong spot.
test('multiple arrow keys in one stdin chunk all move the cursor', async () => {
  const store = createStore(getDefaultAppState())
  const stdout = makeStdout()
  const stdin = makeStdin()
  let current: Snapshot = { value: '', offset: 0 }
  const app = renderSync(
    <AppStoreContext.Provider value={store}>
      <Harness initial="0123456789" snapshot={s => (current = s)} />
    </AppStoreContext.Provider>,
    { stdout, stdin, patchConsole: false, exitOnCtrlC: false },
  )
  try {
    await new Promise(r => setTimeout(r, 150))

    // Five left arrows in a single chunk.
    stdin.write('\x1b[D\x1b[D\x1b[D\x1b[D\x1b[D')
    await new Promise(r => setTimeout(r, 150))
    expect(current.offset).toBe(5)

    // Typing then inserts at the moved cursor, not the pre-batch end.
    stdin.write('X')
    await new Promise(r => setTimeout(r, 150))
    expect(current.value).toBe('01234X56789')
  } finally {
    app.unmount()
  }
}, 15_000)
