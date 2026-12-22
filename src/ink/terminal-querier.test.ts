import { describe, expect, test } from 'bun:test'
import { INITIAL_STATE, parseMultipleKeypresses } from './parse-keypress.js'
import { OSC } from './termio/osc.js'
import { TerminalQuerier, programStatus } from './terminal-querier.js'

function mockStdout(): { stdout: NodeJS.WriteStream; writes: string[] } {
  const writes: string[] = []
  const stdout = {
    write(chunk: string) {
      writes.push(chunk)
      return true
    },
  } as unknown as NodeJS.WriteStream
  return { stdout, writes }
}

describe('programStatus query', () => {
  test('request contains ESC ] 7501 ; ? and matcher recognizes OSC 7501', () => {
    const query = programStatus()
    expect(query.request).toContain('\x1b]7501;?')
    expect(query.request).toContain(String(OSC.PROGRAM_STATUS))

    expect(
      query.match({
        type: 'osc',
        code: 7501,
        data: 'state=idle:app=claudium',
      }),
    ).toBe(true)
    expect(
      query.match({ type: 'osc', code: 7501, data: '?' }),
    ).toBe(true)
    expect(
      query.match({ type: 'osc', code: 11, data: 'rgb:0/0/0' }),
    ).toBe(false)
    expect(query.match({ type: 'da1', params: [] })).toBe(false)
  })

  test('TerminalQuerier resolves on an OSC 7501 response', async () => {
    const { stdout, writes } = mockStdout()
    const querier = new TerminalQuerier(stdout)

    const pending = querier.send(programStatus())
    const flushed = querier.flush()
    expect(writes[0]).toContain('\x1b]7501;?')

    querier.onResponse({
      type: 'osc',
      code: 7501,
      data: 'state=idle:app=claudium',
    })
    querier.onResponse({ type: 'da1', params: [] })

    expect(await pending).toEqual({
      type: 'osc',
      code: 7501,
      data: 'state=idle:app=claudium',
    })
    await flushed
  })

  test('TerminalQuerier resolves undefined when DA1 arrives first', async () => {
    const { stdout, writes } = mockStdout()
    const querier = new TerminalQuerier(stdout)

    const pending = querier.send(programStatus())
    const flushed = querier.flush()
    expect(writes).toEqual([programStatus().request, '\x1b[c'])

    // Unsupported terminal ignores OSC 7501 and only answers DA1.
    querier.onResponse({ type: 'da1', params: [] })
    await flushed

    expect(await pending).toBeUndefined()
  })
})

describe('parse-keypress OSC 7501 response', () => {
  test('recognizes a 7501 response as an osc TerminalResponse', () => {
    const [keys] = parseMultipleKeypresses(
      INITIAL_STATE,
      '\x1b]7501;state=working:app=claudium\x07',
    )
    expect(keys[0]).toEqual({
      kind: 'response',
      sequence: '\x1b]7501;state=working:app=claudium\x07',
      response: {
        type: 'osc',
        code: 7501,
        data: 'state=working:app=claudium',
      },
    })
  })
})
