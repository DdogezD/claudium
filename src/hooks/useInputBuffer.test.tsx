import { expect, test } from 'bun:test'
import { Writable } from 'node:stream'
import Box from '../ink/components/Box.js'
import { renderSync } from '../ink/root.js'
import { useInputBuffer, type UseInputBufferResult } from './useInputBuffer.js'

function captureApi(debounceMs: number): {
  api: () => UseInputBufferResult
  unmount: () => void
} {
  let captured: UseInputBufferResult | undefined
  function Harness() {
    captured = useInputBuffer({ maxBufferSize: 50, debounceMs })
    return <Box />
  }
  const stdout = Object.assign(
    new Writable({
      write(_chunk, _encoding, done) {
        done()
      },
    }),
    { columns: 80, rows: 24, isTTY: false },
  ) as NodeJS.WriteStream
  const app = renderSync(<Harness />, {
    stdout,
    patchConsole: false,
    exitOnCtrlC: false,
  })
  return {
    api: () => {
      if (!captured) throw new Error('hook not mounted')
      return captured
    },
    unmount: () => app.unmount(),
  }
}

async function tick(): Promise<void> {
  await new Promise(resolve => setTimeout(resolve, 0))
}

test('undo restores the previous snapshot after the first edit', async () => {
  const { api, unmount } = captureApi(0)
  try {
    expect(api().canUndo).toBe(false)
    api().pushToBuffer('', 0)
    await tick()
    expect(api().canUndo).toBe(true)
    expect(api().undo()?.text).toBe('')
    await tick()
    expect(api().canUndo).toBe(false)
  } finally {
    unmount()
  }
})

test('undo steps back through snapshots in order', async () => {
  const { api, unmount } = captureApi(0)
  try {
    api().pushToBuffer('', 0)
    api().pushToBuffer('a', 1)
    api().pushToBuffer('ab', 2)
    await tick()
    expect(api().undo()?.text).toBe('ab')
    await tick()
    expect(api().undo()?.text).toBe('a')
    await tick()
    expect(api().undo()?.text).toBe('')
    await tick()
    expect(api().undo()).toBeUndefined()
  } finally {
    unmount()
  }
})

test('pushing after undo truncates the redo tail', async () => {
  const { api, unmount } = captureApi(0)
  try {
    api().pushToBuffer('', 0)
    api().pushToBuffer('a', 1)
    await tick()
    expect(api().undo()?.text).toBe('a')
    await tick()
    api().pushToBuffer('x', 1)
    await tick()
    expect(api().undo()?.text).toBe('x')
    await tick()
    expect(api().undo()?.text).toBe('')
    await tick()
    expect(api().undo()).toBeUndefined()
  } finally {
    unmount()
  }
})

test('clearBuffer resets undo history', async () => {
  const { api, unmount } = captureApi(0)
  try {
    api().pushToBuffer('', 0)
    await tick()
    expect(api().canUndo).toBe(true)
    api().clearBuffer()
    await tick()
    expect(api().canUndo).toBe(false)
    expect(api().undo()).toBeUndefined()
  } finally {
    unmount()
  }
})
