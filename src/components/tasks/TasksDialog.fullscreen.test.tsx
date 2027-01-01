import { beforeEach, expect, mock, test } from 'bun:test'
import { PassThrough, Writable } from 'node:stream'
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import React from 'react'
import { renderSync } from '../../ink/root.js'
import instances from '../../ink/instances.js'
import type { ScrollBoxHandle } from '../../ink/components/ScrollBox.js'
import { AlternateScreen } from '../../ink/components/AlternateScreen.js'
import { AppStoreContext, getDefaultAppState } from '../../state/AppState.js'
import { createStore } from '../../state/store.js'
import { getMemoryFiles } from '../../utils/claudemd.js'
import { resetSettingsCache } from '../../utils/settings/settingsCache.js'
import { createTaskStateBase } from '../../Task.js'
import { getTaskOutputPath } from '../../utils/task/diskOutput.js'
import { FullscreenLayout } from '../FullscreenLayout.js'
import { TasksDialog } from './TasksDialog.js'
import {
  clearGoal,
  getGoal,
  setGoal,
} from '../../services/goal/goalState.js'

;(globalThis as { MACRO?: unknown }).MACRO ??= {
  VERSION: '0.0.0-test',
  BUILD_TIME: 'test',
  PACKAGE_URL: 'test',
}

beforeEach(async () => {
  process.env.CLAUDE_CODE_NO_FLICKER = '1'
  process.env.USER_TYPE = 'external'
  process.env.NODE_ENV = 'test'
  resetSettingsCache()
  await getMemoryFiles()
})

function makeStdout(cols: number, rows: number): NodeJS.WriteStream {
  return Object.assign(
    new Writable({ write(_c: unknown, _e: unknown, done: () => void) { done() } }),
    { columns: cols, rows, isTTY: true },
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

function screenLines(ink: any): string[] {
  const s = ink.frontFrame.screen
  const lines: string[] = []
  for (let y = 0; y < s.height; y++) {
    let line = ''
    for (let x = 0; x < s.width; x++) {
      line += s.charPool.get(s.cells[(y * s.width + x) * 2]!)
    }
    lines.push(line.trimEnd())
  }
  return lines
}

// The fullscreen tasks dialog renders in FullscreenLayout's modal slot, whose
// pane is height-capped. A tall shell-detail body used to push the input
// guide (key hints) past the clip: at 24 rows the hints disappeared entirely.
// Dialog must cap its body so the hint row always remains visible.
test('fullscreen tasks detail keeps its key hints visible on a short terminal', async () => {
  const store = createStore(getDefaultAppState())
  const base = createTaskStateBase('shell-1', 'local_bash', 'run something')
  store.setState(prev => ({
    ...prev,
    tasks: {
      'shell-1': {
        ...base,
        status: 'running',
        command: 'echo hello',
        completionStatusSentInAttachment: false,
        shellCommand: null,
        lastReportedTotalLines: 0,
        isBackgrounded: true,
      } as never,
    },
  }))
  const outPath = getTaskOutputPath('shell-1')
  await mkdir(dirname(outPath), { recursive: true })
  await writeFile(
    outPath,
    Array.from({ length: 30 }, (_, i) => `output line ${i}`).join('\n'),
  )

  // 16 rows: without the Dialog body cap the guide row gets clipped here.
  const stdout = makeStdout(90, 16)
  const stdin = makeStdin()
  const scrollRef = React.createRef<ScrollBoxHandle>()
  const modalScrollRef = React.createRef<ScrollBoxHandle>()
  const element = (
    <AppStoreContext.Provider value={store}>
      <AlternateScreen mouseTracking={true}>
        <FullscreenLayout
          scrollRef={scrollRef}
          modalScrollRef={modalScrollRef as never}
          scrollable={<></>}
          modal={<TasksDialog onDone={() => {}} initialDetailTaskId="shell-1" />}
          bottom={<></>}
        />
      </AlternateScreen>
    </AppStoreContext.Provider>
  )
  const app = renderSync(element, {
    stdout,
    stdin,
    patchConsole: false,
    exitOnCtrlC: false,
  })
  const ink = instances.get(stdout) as any
  try {
    await new Promise(r => setTimeout(r, 250))
    ink.setAltScreenActive(true, true)
    app.rerender(element)
    await new Promise(r => setTimeout(r, 250))

    const lines = screenLines(ink)
    expect(lines.some(l => l.includes('Shell details'))).toBe(true)
    // The hint row survives the height cap.
    expect(lines.some(l => l.includes('to close'))).toBe(true)
    expect(lines.some(l => l.includes('to go back'))).toBe(true)
  } finally {
    app.unmount()
  }
}, 20_000)

function mountTasksDialog(
  onDone: (result?: string, options?: any) => void,
  tasks: Record<string, unknown> = {},
) {
  const store = createStore(getDefaultAppState())
  store.setState(prev => ({ ...prev, tasks: tasks as never }))
  const stdout = makeStdout(100, 30)
  const stdin = makeStdin()
  const scrollRef = React.createRef<ScrollBoxHandle>()
  const modalScrollRef = React.createRef<ScrollBoxHandle>()
  const element = (
    <AppStoreContext.Provider value={store}>
      <AlternateScreen mouseTracking={true}>
        <FullscreenLayout
          scrollRef={scrollRef}
          modalScrollRef={modalScrollRef as never}
          scrollable={<></>}
          modal={<TasksDialog onDone={onDone} />}
          bottom={<></>}
        />
      </AlternateScreen>
    </AppStoreContext.Provider>
  )
  const app = renderSync(element, {
    stdout,
    stdin,
    patchConsole: false,
    exitOnCtrlC: false,
  })
  const ink = instances.get(stdout) as any
  const settle = () => new Promise(r => setTimeout(r, 200))
  const paint = async () => {
    await settle()
    ink.setAltScreenActive(true, true)
    app.rerender(element)
    await settle()
  }
  return {
    app,
    stdin,
    ink,
    store,
    paint,
    lines: () => screenLines(ink),
  }
}

test('p pauses and x clears an active goal from the goal details dialog', async () => {
  clearGoal()
  setGoal('All tests pass')
  const onDone = mock(() => {})
  const view = mountTasksDialog(onDone)
  try {
    await view.paint()
    const lines = view.lines()
    expect(lines.some(l => l.includes('Goal details'))).toBe(true)
    expect(lines.some(l => l.includes('p to pause'))).toBe(true)
    expect(lines.some(l => l.includes('x to clear'))).toBe(true)

    view.stdin.write('p')
    await new Promise(r => setTimeout(r, 200))
    expect(getGoal()?.status).toBe('paused')
    expect(getGoal()?.reason).toBe('Paused from /tasks')
    expect(onDone).toHaveBeenNthCalledWith(
      1,
      'Goal paused. Run /goal resume to continue.',
      { display: 'system' },
    )

    view.stdin.write('x')
    await new Promise(r => setTimeout(r, 200))
    expect(getGoal()).toBeUndefined()
    expect(onDone).toHaveBeenNthCalledWith(2, 'Goal cleared.', {
      display: 'system',
    })
  } finally {
    view.app.unmount()
    clearGoal()
  }
}, 20_000)

test('p pauses a goal and x clears it after confirming in the /tasks list', async () => {
  clearGoal()
  setGoal('All tests pass')
  const onDone = mock(() => {})
  const base = createTaskStateBase('shell-2', 'local_bash', 'run something')
  const view = mountTasksDialog(onDone, {
    'shell-2': {
      ...base,
      status: 'running',
      command: 'echo hello',
      completionStatusSentInAttachment: false,
      shellCommand: null,
      lastReportedTotalLines: 0,
      isBackgrounded: true,
    },
  })
  try {
    await view.paint()
    let lines = view.lines()
    expect(lines.some(l => l.includes('All tests pass'))).toBe(true)
    expect(lines.some(l => l.includes('p to pause'))).toBe(true)
    expect(lines.some(l => l.includes('x to clear'))).toBe(true)

    // x arms the clear confirmation; a second x clears the goal.
    view.stdin.write('x')
    await new Promise(r => setTimeout(r, 200))
    expect(getGoal()?.status).toBe('active')
    expect(onDone).not.toHaveBeenCalled()
    lines = view.lines()
    expect(lines.some(l => l.includes('press x again to clear'))).toBe(true)
    expect(lines.some(l => l.includes('x to confirm clear'))).toBe(true)

    view.stdin.write('x')
    await new Promise(r => setTimeout(r, 200))
    expect(getGoal()).toBeUndefined()
    expect(onDone).toHaveBeenCalledWith('Goal cleared.', {
      display: 'system',
    })
  } finally {
    view.app.unmount()
    clearGoal()
  }
}, 20_000)

test('p pauses an active goal from the /tasks list', async () => {
  clearGoal()
  setGoal('All tests pass')
  const onDone = mock(() => {})
  const base = createTaskStateBase('shell-3', 'local_bash', 'run something')
  const view = mountTasksDialog(onDone, {
    'shell-3': {
      ...base,
      status: 'running',
      command: 'echo hello',
      completionStatusSentInAttachment: false,
      shellCommand: null,
      lastReportedTotalLines: 0,
      isBackgrounded: true,
    },
  })
  try {
    await view.paint()
    view.stdin.write('p')
    await new Promise(r => setTimeout(r, 200))
    expect(getGoal()?.status).toBe('paused')
    expect(getGoal()?.reason).toBe('Paused from /tasks')
    expect(onDone).toHaveBeenCalledWith(
      'Goal paused. Run /goal resume to continue.',
      { display: 'system' },
    )
  } finally {
    view.app.unmount()
    clearGoal()
  }
}, 20_000)

test('p pauses an active plan from the /tasks list with a paused note', async () => {
  clearGoal()
  setGoal('Implement the approved plan: Ship it', { kind: 'plan', title: 'Ship it' })
  const onDone = mock(() => {})
  const base = createTaskStateBase('shell-4', 'local_bash', 'run something')
  const view = mountTasksDialog(onDone, {
    'shell-4': {
      ...base,
      status: 'running',
      command: 'echo hello',
      completionStatusSentInAttachment: false,
      shellCommand: null,
      lastReportedTotalLines: 0,
      isBackgrounded: true,
    },
  })
  try {
    await view.paint()
    const lines = view.lines()
    expect(lines.some(l => l.includes('Plan active'))).toBe(true)
    expect(lines.some(l => l.includes('p to pause'))).toBe(true)

    view.stdin.write('p')
    await new Promise(r => setTimeout(r, 200))
    expect(getGoal()?.status).toBe('paused')
    expect(getGoal()?.reason).toBe('Paused from /tasks')
    expect(onDone).toHaveBeenCalledWith(
      'Plan paused. Run /goal resume to continue.',
      { display: 'system' },
    )
  } finally {
    view.app.unmount()
    clearGoal()
  }
}, 20_000)
