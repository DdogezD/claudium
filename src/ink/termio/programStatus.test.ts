import { describe, expect, test } from 'bun:test'
import { Buffer } from 'buffer'
import { OSC, osc, parseOSC } from './osc.js'
import {
  PROGRAM_STATUS_TEXT_MAX_LENGTH,
  formatProgramStatus,
  formatProgramStatusClear,
  formatProgramStatusReport,
  parseProgramStatusData,
} from './programStatus.js'

const b64 = (text: string) => Buffer.from(text, 'utf8').toString('base64')

describe('formatProgramStatusReport', () => {
  test('non-clear states include app=claudium', () => {
    for (const state of ['idle', 'working', 'done', 'error'] as const) {
      expect(formatProgramStatusReport({ state })).toBe(
        `state=${state}:app=claudium`,
      )
    }
  })

  test('blocked requires a kind and defaults to question', () => {
    expect(formatProgramStatusReport({ state: 'blocked' })).toBe(
      'state=blocked:app=claudium:kind=question',
    )
    expect(
      formatProgramStatusReport({ state: 'blocked', kind: 'permission' }),
    ).toBe('state=blocked:app=claudium:kind=permission')
    expect(
      formatProgramStatusReport({ state: 'blocked', kind: 'auth' }),
    ).toBe('state=blocked:app=claudium:kind=auth')
  })

  test('progress is clamped and rounded for working/blocked only', () => {
    expect(formatProgramStatusReport({ state: 'working', progress: -4 })).toBe(
      'state=working:app=claudium:progress=0',
    )
    expect(formatProgramStatusReport({ state: 'working', progress: 120.7 })).toBe(
      'state=working:app=claudium:progress=100',
    )
    expect(
      formatProgramStatusReport({ state: 'working', progress: 42.6 }),
    ).toBe('state=working:app=claudium:progress=43')
    expect(
      formatProgramStatusReport({
        state: 'blocked',
        kind: 'permission',
        progress: 50,
      }),
    ).toBe('state=blocked:app=claudium:kind=permission:progress=50')
    // progress is not part of the wire format for other states
    expect(formatProgramStatusReport({ state: 'done', progress: 10 })).toBe(
      'state=done:app=claudium',
    )
    expect(formatProgramStatusReport({ state: 'idle', progress: 10 })).toBe(
      'state=idle:app=claudium',
    )
  })

  test('msg and title are Base64-encoded UTF-8', () => {
    expect(
      formatProgramStatusReport({
        state: 'done',
        msg: '完成',
        title: '任务标题',
      }),
    ).toBe(
      `state=done:app=claudium:title=${b64('任务标题')}:msg=${b64('完成')}`,
    )
    const parsed = parseProgramStatusData(
      formatProgramStatusReport({ state: 'done', msg: '完成' }),
    )
    expect(parsed.msg).toBe('完成')
  })

  test('control characters are stripped and empty text is omitted', () => {
    const payload = formatProgramStatusReport({
      state: 'error',
      msg: 'bad\x1b[31m\nbody\x07',
      title: '\x00\x1b',
    })
    expect(payload).toBe(`state=error:app=claudium:msg=${b64('bad[31m body')}`)
    expect(payload).not.toContain(b64('\x1b'))
    // Decoding never yields control characters.
    const decoded = Buffer.from(payload.split('msg=')[1]!, 'base64').toString(
      'utf8',
    )
    expect(decoded).toBe('bad[31m body')
    expect(formatProgramStatusReport({ state: 'idle', msg: '\x01' })).toBe(
      'state=idle:app=claudium',
    )
  })

  test('long text is truncated before Base64 encoding', () => {
    const long = 'a'.repeat(PROGRAM_STATUS_TEXT_MAX_LENGTH + 50)
    const payload = formatProgramStatusReport({ state: 'done', msg: long })
    const encoded = payload.split('msg=')[1]!
    expect(Buffer.from(encoded, 'base64').toString('utf8')).toHaveLength(
      PROGRAM_STATUS_TEXT_MAX_LENGTH,
    )
  })

  test('clear omits app and allows an optional id', () => {
    expect(formatProgramStatusReport({ state: 'clear' })).toBe('state=clear')
    expect(formatProgramStatusReport({ state: 'clear' })).not.toContain('app=')
    expect(
      formatProgramStatusReport({ state: 'clear', id: 'task-1' }),
    ).toBe('state=clear:id=task-1')
    expect(formatProgramStatusReport({ state: 'clear', msg: 'hidden' })).toBe(
      'state=clear',
    )
  })

  test('id is included for non-clear states', () => {
    expect(formatProgramStatusReport({ state: 'working', id: 'task_1' })).toBe(
      'state=working:app=claudium:id=task_1',
    )
  })
})

describe('formatProgramStatus', () => {
  test('wraps the report in OSC 7501', () => {
    const seq = formatProgramStatus({ state: 'working' })
    expect(seq).toBe(osc(OSC.PROGRAM_STATUS, 'state=working:app=claudium'))
    expect(seq).toContain('\x1b]7501;state=working:app=claudium')
  })

  test('clear helper emits state=clear', () => {
    expect(formatProgramStatusClear()).toBe(
      osc(OSC.PROGRAM_STATUS, 'state=clear'),
    )
    expect(formatProgramStatusClear('abc')).toBe(
      osc(OSC.PROGRAM_STATUS, 'state=clear:id=abc'),
    )
  })
})

describe('parseOSC OSC 7501', () => {
  test('parses query and report payloads', () => {
    expect(parseOSC(`7501;?`)).toEqual({
      type: 'programStatus',
      action: { isQuery: true },
    })
    expect(
      parseOSC(
        `7501;state=blocked:app=claudium:kind=permission:progress=80:msg=${b64('需要审批')}`,
      ),
    ).toEqual({
      type: 'programStatus',
      action: {
        isQuery: false,
        state: 'blocked',
        app: 'claudium',
        kind: 'permission',
        progress: 80,
        msg: '需要审批',
      },
    })
  })

  test('does not fall through to unknown', () => {
    const action = parseOSC('7501;state=idle:app=claudium')
    expect(action?.type).toBe('programStatus')
    expect(action?.type).not.toBe('unknown')
  })
})
