import { afterEach, beforeEach, expect, test } from 'bun:test'
import { PassThrough, Writable } from 'node:stream'
import React from 'react'
import { getSessionId, setIsInteractive } from '../bootstrap/state.js'
import instances from '../ink/instances.js'
import { renderSync } from '../ink/root.js'
import { Box } from '../ink.js'
import { clearGoal, setGoal } from '../services/goal/goalState.js'
import { AppStoreContext, getDefaultAppState } from '../state/AppState.js'
import { createStore } from '../state/store.js'
import type { Task } from '../utils/tasks.js'
import { useActiveGoalState } from './GoalStatusRow.js'
import { MessageResponse } from './MessageResponse.js'
import { TaskListV2 } from './TaskListV2.js'

;(globalThis as { MACRO?: unknown }).MACRO ??= {
  VERSION: '0.0.0-test',
  BUILD_TIME: 'test',
  PACKAGE_URL: 'test',
}

type InkLike = {
  frontFrame: {
    screen: {
      width: number
      height: number
      cells: Int32Array
      charPool: { get(id: number): string }
    }
  }
}

let originalInteractive: boolean
let cleanup: (() => void) | null = null

beforeEach(() => {
  originalInteractive = false
  setIsInteractive(true)
})

afterEach(() => {
  cleanup?.()
  cleanup = null
  clearGoal()
  clearGoal(getSessionId())
  setIsInteractive(originalInteractive)
})

function makeStdout(columns = 100, rows = 24): NodeJS.WriteStream {
  return Object.assign(
    new Writable({
      write(_chunk: unknown, _encoding: unknown, done: () => void) {
        done()
      },
    }),
    { columns, rows, isTTY: true },
  ) as unknown as NodeJS.WriteStream
}

function makeStdin(): NodeJS.ReadStream {
  return Object.assign(new PassThrough(), {
    isTTY: true,
    isRaw: false,
    setRawMode: () => {},
    ref: () => {},
    unref: () => {},
  }) as unknown as NodeJS.ReadStream
}

function screenLines(ink: InkLike): string[] {
  const screen = ink.frontFrame.screen
  const lines: string[] = []
  for (let y = 0; y < screen.height; y++) {
    let line = ''
    for (let x = 0; x < screen.width; x++) {
      line += screen.charPool.get(screen.cells[(y * screen.width + x) * 2]!)
    }
    lines.push(line.trimEnd())
  }
  return lines
}

function makeTask(id: string, subject: string, status: Task['status']): Task {
  return {
    id,
    subject,
    description: subject,
    status,
    blocks: [],
    blockedBy: [],
  }
}

async function mount(element: React.ReactNode, columns?: number, rows?: number) {
  const store = createStore(getDefaultAppState())
  const stdout = makeStdout(columns, rows)
  const stdin = makeStdin()
  const app = renderSync(
    <AppStoreContext.Provider value={store}>{element}</AppStoreContext.Provider>,
    { stdout, stdin, patchConsole: false, exitOnCtrlC: false },
  )
  cleanup = () => {
    app.unmount()
    instances.delete(stdout)
  }
  await new Promise(resolve => setTimeout(resolve, 150))
  const ink = instances.get(stdout) as unknown as InkLike
  return { lines: screenLines(ink) }
}

function SpinnerLikeList({
  tasks,
  isStandalone = false,
  wrapInMessageResponse = true,
}: {
  tasks: Task[]
  isStandalone?: boolean
  wrapInMessageResponse?: boolean
}): React.ReactNode {
  const goal = useActiveGoalState()
  const list = (
    <TaskListV2 tasks={tasks} isStandalone={isStandalone} goal={goal} />
  )
  return wrapInMessageResponse ? <MessageResponse>{list}</MessageResponse> : list
}

test('tasks form one indented branch beneath the goal', async () => {
  setGoal('All tests pass', { sessionId: getSessionId() })
  const tasks = [
    makeTask('1', 'Write regression tests', 'in_progress'),
    makeTask('2', 'Update docs', 'pending'),
  ]
  // Simulate the Spinner layout: one MessageResponse around the list.
  const { lines } = await mount(
    <Box flexDirection="column" width="100%">
      <SpinnerLikeList tasks={tasks} />
    </Box>,
  )
  const gutterRows = lines.filter(line => line.includes('⎿'))
  expect(gutterRows).toHaveLength(2)
  expect(gutterRows[0]).toMatch(/^  ⎿\s+Goal: All tests pass/)
  expect(gutterRows[1]).toMatch(/^ {5}⎿\s+\S+ Write regression tests/)
  const firstTaskRow = lines.indexOf(gutterRows[1]!)
  expect(lines[firstTaskRow + 1]).toMatch(/^ {8}\S+ Update docs/)
})

test('a plan shows its title above the nested task branch', async () => {
  setGoal('Implement the approved plan: Ship it', {
    sessionId: getSessionId(),
    kind: 'plan',
    title: 'Ship it',
  })
  const tasks = [makeTask('1', 'Ship the release', 'pending')]
  const { lines } = await mount(
    <Box flexDirection="column" width="100%">
      <SpinnerLikeList tasks={tasks} />
    </Box>,
  )
  const planRow = lines.findIndex(line => line.includes('Plan:'))
  expect(planRow).toBeGreaterThanOrEqual(0)
  expect(lines[planRow]).toMatch(/^  ⎿\s+Plan: Ship it/)
  expect(lines[planRow + 1]).toMatch(/^ {5}⎿\s+\S+ Ship the release/)
})

test('goal with no tasks renders a single gutter and the goal text', async () => {
  setGoal('All tests pass', { sessionId: getSessionId() })
  const { lines } = await mount(
    <Box flexDirection="column" width="100%">
      <SpinnerLikeList tasks={[]} />
    </Box>,
  )
  expect(lines.filter(line => line.includes('⎿')).length).toBe(1)
  expect(lines.some(line => line.includes('Goal: All tests pass'))).toBe(true)
})

test('a short viewport that hides the task rows does not show an empty branch', async () => {
  setGoal('All tests pass', { sessionId: getSessionId() })
  const tasks = [makeTask('1', 'Write regression tests', 'pending')]
  const { lines } = await mount(<SpinnerLikeList tasks={tasks} />, 100, 10)
  const gutterRows = lines.filter(line => line.includes('⎿'))
  expect(gutterRows).toHaveLength(1)
  expect(gutterRows[0]).toContain('Goal: All tests pass')
  expect(lines.some(line => line.includes('Write regression tests'))).toBe(false)
})

test('tasks without a goal render one gutter and no goal text', async () => {
  const tasks = [makeTask('1', 'Write regression tests', 'pending')]
  const { lines } = await mount(
    <Box flexDirection="column" width="100%">
      <SpinnerLikeList tasks={tasks} />
    </Box>,
  )
  expect(lines.filter(line => line.includes('⎿')).length).toBe(1)
  expect(lines.some(line => line.includes('Goal:'))).toBe(false)
  expect(lines.some(line => line.includes('Plan:'))).toBe(false)
})

test('standalone list puts its task count and rows in the goal branch', async () => {
  setGoal('All tests pass', { sessionId: getSessionId() })
  const tasks = [
    makeTask('1', 'Write regression tests', 'completed'),
    makeTask('2', 'Update docs', 'in_progress'),
    makeTask('3', 'Ship it', 'pending'),
  ]
  const { lines } = await mount(
    <Box flexDirection="column" width="100%">
      <SpinnerLikeList
        tasks={tasks}
        isStandalone={true}
        wrapInMessageResponse={false}
      />
    </Box>,
  )
  const goalRow = lines.findIndex(line => line.includes('Goal: All tests pass'))
  expect(goalRow).toBeGreaterThanOrEqual(0)
  expect(lines[goalRow]).toMatch(/^  ⎿\s+Goal: All tests pass/)
  expect(lines[goalRow + 1]).toMatch(
    /^ {5}⎿\s+3 tasks \(1 done, 1 in progress, 1 open\)/,
  )
  expect(lines[goalRow + 2]).toMatch(/^ {8}\S+ Write regression tests/)
})
