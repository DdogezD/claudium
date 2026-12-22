import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { Writable } from 'node:stream'
import React, { useEffect } from 'react'
import { renderSync, type Instance } from '../root.js'
import reconciler from '../reconciler.js'
import { TerminalWriteProvider } from '../useTerminalNotification.js'
import {
  resetProgramStatusSupported,
  setProgramStatusSupported,
} from '../terminal.js'
import {
  ProgramStatusReporter,
  deriveProgramStatus,
  formatSessionStatusPayload,
  useProgramStatus,
  type ProgramStatusSessionState,
} from './use-program-status.js'

const IDLE = 'state=idle:app=claudium'
const CLEAR = 'state=clear'

function payloadOf(sequence: string): string {
  // Extract `state=...` between `\x1b]7501;` and BEL/ST.
  const m = /\x1b\]7501;(.*?)(?:\x07|\x1b\\)/.exec(sequence)
  if (!m) throw new Error(`not an OSC 7501 sequence: ${JSON.stringify(sequence)}`)
  return m[1]!
}

/** Keep only the OSC 7501 writes (Ink also paints frame data to stdout). */
function statusWrites(writes: string[]): string[] {
  return writes.filter(w => w.includes('\x1b]7501;')).map(payloadOf)
}

describe('deriveProgramStatus', () => {
  test('idle state produces no active report', () => {
    expect(deriveProgramStatus({ isLoading: false })).toBeNull()
    expect(formatSessionStatusPayload({ isLoading: false })).toBeNull()
  })

  test('active query maps to working', () => {
    expect(deriveProgramStatus({ isLoading: true })).toEqual({
      state: 'working',
      msg: undefined,
      title: undefined,
    })
    expect(formatSessionStatusPayload({ isLoading: true })).toBe(
      'state=working:app=claudium',
    )
  })

  test('permission prompt maps to blocked:permission with tool name', () => {
    expect(
      deriveProgramStatus({
        isLoading: true,
        permissionPrompt: { toolName: 'Bash' },
        focusedDialog: 'tool-permission',
      }),
    ).toEqual({
      state: 'blocked',
      kind: 'permission',
      msg: 'Approval needed: Bash',
      title: undefined,
    })
  })

  test('question-style tools map to blocked:question', () => {
    for (const toolName of ['AskUserQuestion', 'ExitPlanMode', 'EnterPlanMode']) {
      expect(
        deriveProgramStatus({
          isLoading: true,
          permissionPrompt: { toolName },
          focusedDialog: 'tool-permission',
        }),
      ).toEqual({
        state: 'blocked',
        kind: 'question',
        msg: 'Input needed',
        title: undefined,
      })
    }
  })

  test('prompt / elicitation dialogs map to blocked:question', () => {
    for (const focusedDialog of ['prompt', 'elicitation']) {
      expect(
        deriveProgramStatus({ isLoading: true, focusedDialog })?.kind,
      ).toBe('question')
    }
    expect(
      deriveProgramStatus({ isLoading: true, questionPrompt: true }),
    ).toEqual({
      state: 'blocked',
      kind: 'question',
      msg: 'Input needed',
      title: undefined,
    })
  })

  test('sandbox / worker prompts map to blocked:permission', () => {
    expect(
      deriveProgramStatus({
        isLoading: true,
        focusedDialog: 'sandbox-permission',
      }),
    ).toEqual({
      state: 'blocked',
      kind: 'permission',
      msg: 'Approval needed',
      title: undefined,
    })
    expect(
      deriveProgramStatus({ isLoading: true, sandboxPermissionPrompt: true })
        ?.kind,
    ).toBe('permission')
  })

  test('unseen result maps to done', () => {
    expect(
      deriveProgramStatus({ isLoading: false, hasUnseenResult: true }),
    ).toEqual({
      state: 'done',
      msg: undefined,
      title: undefined,
    })
  })

  test('error message maps to error', () => {
    expect(
      deriveProgramStatus({
        isLoading: false,
        errorMessage: 'API Error: 500',
      }),
    ).toEqual({
      state: 'error',
      msg: 'API Error: 500',
      title: undefined,
    })
  })
})

describe('ProgramStatusReporter', () => {
  test('dedupes identical payloads and transitions through idle', () => {
    const writes: string[] = []
    const reporter = new ProgramStatusReporter(data => writes.push(data))

    const working: ProgramStatusSessionState = { isLoading: true }
    reporter.report(working)
    reporter.report(working)
    expect(writes.map(payloadOf)).toEqual(['state=working:app=claudium'])

    // Another render with the same formatted payload is a no-op.
    reporter.report({ isLoading: true })
    expect(writes).toHaveLength(1)

    // Back to idle emits idle once, then stays quiet.
    reporter.report({ isLoading: false })
    reporter.report({ isLoading: false })
    expect(writes.map(payloadOf)).toEqual([
      'state=working:app=claudium',
      IDLE,
    ])

    // Working again, then blocked, then unmount clear.
    reporter.report({ isLoading: true })
    reporter.report({
      isLoading: true,
      focusedDialog: 'tool-permission',
      permissionPrompt: { toolName: 'Bash' },
    })
    expect(writes.map(payloadOf)).toEqual([
      'state=working:app=claudium',
      IDLE,
      'state=working:app=claudium',
      `state=blocked:app=claudium:kind=permission:msg=${Buffer.from('Approval needed: Bash', 'utf8').toString('base64')}`,
    ])

    reporter.clear()
    reporter.clear()
    expect(writes[writes.length - 1]).toContain(`7501;${CLEAR}`)
    expect(writes.map(payloadOf).at(-1)).toBe(CLEAR)
  })

  test('done and error are emitted once and not repeated', () => {
    const writes: string[] = []
    const reporter = new ProgramStatusReporter(data => writes.push(data))
    reporter.report({ isLoading: false, hasUnseenResult: true })
    reporter.report({ isLoading: false, hasUnseenResult: true })
    expect(writes.map(payloadOf)).toEqual(['state=done:app=claudium'])

    reporter.report({
      isLoading: false,
      hasUnseenResult: true,
      errorMessage: 'boom',
    })
    reporter.report({
      isLoading: false,
      hasUnseenResult: true,
      errorMessage: 'boom',
    })
    expect(writes.map(payloadOf)).toEqual([
      'state=done:app=claudium',
      `state=error:app=claudium:msg=${Buffer.from('boom', 'utf8').toString('base64')}`,
    ])
  })

  test('steady idle at startup writes nothing; clear on exit still works', () => {
    const writes: string[] = []
    const reporter = new ProgramStatusReporter(data => writes.push(data))
    reporter.report({ isLoading: false })
    expect(writes).toHaveLength(0)
    reporter.clear()
    expect(writes.map(payloadOf)).toEqual([CLEAR])
  })
})

describe('useProgramStatus hook', () => {
  let app: Instance | undefined

  beforeEach(() => {
    resetProgramStatusSupported()
  })

  afterEach(() => {
    app?.unmount()
    app = undefined
    resetProgramStatusSupported()
  })

  function mount(initial: ProgramStatusSessionState) {
    const writes: string[] = []
    let setState: React.Dispatch<React.SetStateAction<ProgramStatusSessionState>> | null =
      null
    const stdout = Object.assign(
      new Writable({
        write(chunk, _encoding, done) {
          writes.push(chunk.toString())
          done()
        },
      }),
      { columns: 80, rows: 24, isTTY: false },
    ) as NodeJS.WriteStream

    function Probe() {
      const [state, set] = React.useState(initial)
      useEffect(() => {
        setState = set
      }, [])
      useProgramStatus(state)
      return React.createElement('ink-text', null, 'status')
    }

    app = renderSync(
      <TerminalWriteProvider value={data => writes.push(data)}>
        <Probe />
      </TerminalWriteProvider>,
      { stdout, patchConsole: false, exitOnCtrlC: false },
    )
    return {
      writes,
      update(next: ProgramStatusSessionState) {
        reconciler.flushSyncFromReconciler(() => {
          setState?.(next)
        })
        reconciler.flushPassiveEffects()
      },
    }
  }

  test('writes once support is known, dedupes, and clears on unmount', () => {
    setProgramStatusSupported(true)
    const { writes, update } = mount({ isLoading: true })
    expect(statusWrites(writes)).toContain('state=working:app=claudium')

    const count = statusWrites(writes).length
    update({ isLoading: true })
    expect(statusWrites(writes).length).toBe(count)

    update({
      isLoading: true,
      focusedDialog: 'tool-permission',
      permissionPrompt: { toolName: 'AskUserQuestion' },
    })
    expect(statusWrites(writes).at(-1)).toBe(
      'state=blocked:app=claudium:kind=question:msg=' +
        Buffer.from('Input needed', 'utf8').toString('base64'),
    )

    update({ isLoading: false, hasUnseenResult: true })
    expect(statusWrites(writes).at(-1)).toBe('state=done:app=claudium')

    app?.unmount()
    app = undefined
    expect(statusWrites(writes).at(-1)).toBe(CLEAR)
  })

  test('does not write when support is false or the env opt-out is set', () => {
    setProgramStatusSupported(false)
    const disabledProbe = mount({ isLoading: true })
    expect(statusWrites(disabledProbe.writes)).toHaveLength(0)
    app?.unmount()
    app = undefined

    setProgramStatusSupported(true)
    const previous = process.env.CLAUDE_CODE_DISABLE_PROGRAM_STATUS
    process.env.CLAUDE_CODE_DISABLE_PROGRAM_STATUS = '1'
    try {
      const disabledEnv = mount({ isLoading: true })
      expect(statusWrites(disabledEnv.writes)).toHaveLength(0)
    } finally {
      if (previous === undefined) {
        delete process.env.CLAUDE_CODE_DISABLE_PROGRAM_STATUS
      } else {
        process.env.CLAUDE_CODE_DISABLE_PROGRAM_STATUS = previous
      }
    }
  })
})
