import { beforeEach, expect, test } from 'bun:test'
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
