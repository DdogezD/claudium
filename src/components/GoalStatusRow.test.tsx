import { afterEach, expect, test } from 'bun:test'
import chalk from 'chalk'
import { PassThrough, Writable } from 'node:stream'
import React from 'react'
import { colorize } from '../ink/colorize.js'
import { renderSync } from '../ink/root.js'
import { stringWidth } from '../ink/stringWidth.js'
import { Parser } from '../ink/termio/parser.js'
import {
  GoalStatusItem,
  formatGoalStatusDetail,
  formatGoalStatusLine,
  wrapGoalStatusDetail,
  wrapGoalStatusDetailLines,
} from './GoalStatusRow.js'
import {
  clearGoal,
  recordGoalContinuation,
  setGoal,
  subscribeGoalChanges,
} from '../services/goal/goalState.js'
import { getTheme } from '../utils/theme.js'

const SESSION = 'goal-panel-test-session'

function glyphs(output: string) {
  return new Parser()
    .feed(output)
    .flatMap(action =>
      action.type === 'text'
        ? action.graphemes.map(glyph => ({
            text: glyph.value,
            color: action.style.fg,
          }))
        : [],
    )
}

afterEach(() => {
  clearGoal(SESSION)
  clearGoal()
})

test('formatGoalStatusDetail shows condition and elapsed seconds', () => {
  const goal = setGoal('All tests pass', { sessionId: SESSION })
  const now = goal.createdAt + 65_000
  expect(formatGoalStatusDetail(goal, now)).toBe(
    'All tests pass (1m 5s)',
  )
})

test('formatGoalStatusLine prefixes the Goal: label', () => {
  const goal = setGoal('All tests pass', { sessionId: SESSION })
  expect(formatGoalStatusLine(goal, goal.createdAt + 2_000)).toBe(
    'Goal: All tests pass (2s)',
  )
})

test('formatGoalStatusDetail does not show the turn count', () => {
  const goal = setGoal('All tests pass', { sessionId: SESSION })
  const updated = { ...goal, continuations: 3 }
  expect(formatGoalStatusDetail(updated, goal.createdAt + 5_000)).toBe(
    'All tests pass (5s)',
  )
})

test('formatGoalStatusLine uses Plan: for plan goals and their title', () => {
  const goal = setGoal('Implement the approved plan: Ship it', {
    sessionId: SESSION,
    kind: 'plan',
    title: 'Ship it',
  })
  expect(formatGoalStatusLine(goal, goal.createdAt + 2_000)).toBe(
    'Plan: Ship it (2s)',
  )
})

test('goal state notifies subscribers on every mutation', () => {
  let events = 0
  const unsubscribe = subscribeGoalChanges(() => {
    events++
  })
  try {
    setGoal('finish', { sessionId: SESSION })
    recordGoalContinuation(SESSION)
    clearGoal(SESSION)
    expect(events).toBe(3)
  } finally {
    unsubscribe()
  }
})

test('wrapGoalStatusDetail keeps short details on one line', () => {
  const goal = setGoal('All tests pass', { sessionId: SESSION })
  const lines = wrapGoalStatusDetail(goal, goal.createdAt + 2_000, 80)
  expect(lines).toEqual(['All tests pass (2s)'])
})

test('wrapGoalStatusDetail wraps long conditions across lines', () => {
  const condition =
    'The goal status row and a three-item todo list are visible in this session UI: one goal was proposed and three tasks were created.'
  const goal = setGoal(condition, { sessionId: SESSION })
  const lines = wrapGoalStatusDetail(goal, goal.createdAt + 60_000, 60)
  expect(lines.length).toBeGreaterThan(1)
  expect(lines.length).toBeLessThanOrEqual(3)
  for (const line of lines) {
    expect(stringWidth(line)).toBeLessThanOrEqual(60)
  }
  expect(lines.join(' ').replace(/\s+/g, ' ')).toContain(
    'one goal was proposed and three tasks were created.',
  )
})

test('wrapGoalStatusDetail elides past the line cap with an ellipsis', () => {
  const condition = Array.from({ length: 40 }, (_, i) => `requirement${i}`).join(
    ' ',
  )
  const goal = setGoal(condition, { sessionId: SESSION })
  const lines = wrapGoalStatusDetail(goal, goal.createdAt, 30)
  expect(lines.length).toBe(3)
  expect(lines[2]).toContain('…')
  expect(stringWidth(lines[2]!)).toBeLessThanOrEqual(30)
})

test('wrapGoalStatusDetailLines styles only the elapsed time as dim', () => {
  const goal = setGoal('All tests pass', { sessionId: SESSION })
  const lines = wrapGoalStatusDetailLines(goal, goal.createdAt + 2_000, 80)
  expect(lines).toEqual([
    [
      { text: 'All tests pass', dim: false },
      { text: ' (2s)', dim: true },
    ],
  ])
})

test('wrapGoalStatusDetailLines keeps the title undimmed when it wraps', () => {
  const condition =
    'The goal status row and a three-item todo list are visible in this session UI: one goal was proposed and three tasks were created.'
  const goal = setGoal(condition, { sessionId: SESSION })
  const lines = wrapGoalStatusDetailLines(goal, goal.createdAt + 60_000, 60)
  expect(lines.length).toBeGreaterThan(1)
  expect(lines.length).toBeLessThanOrEqual(3)
  const firstLine = lines[0]!
  expect(firstLine.every(segment => !segment.dim)).toBe(true)
  const lastLine = lines[lines.length - 1]!
  const dimText = lastLine
    .filter(segment => segment.dim)
    .map(segment => segment.text)
    .join('')
  expect(dimText).toContain('(')
  expect(dimText).toContain(')')
  const plain = lines
    .map(line => line.map(segment => segment.text).join(''))
    .join('\n')
  expect(plain).toBe(
    wrapGoalStatusDetail(goal, goal.createdAt + 60_000, 60).join('\n'),
  )
})

test('wrapGoalStatusDetailLines preserves styles when eliding overflow', () => {
  const condition = Array.from({ length: 40 }, (_, i) => `requirement${i}`).join(
    ' ',
  )
  const goal = setGoal(condition, { sessionId: SESSION })
  const lines = wrapGoalStatusDetailLines(goal, goal.createdAt, 30)
  const plain = lines.map(line =>
    line.map(segment => segment.text).join(''),
  )
  expect(plain).toEqual(wrapGoalStatusDetail(goal, goal.createdAt, 30))
  expect(plain.length).toBe(3)
  expect(plain[2]).toContain('…')
  for (const line of plain) {
    expect(stringWidth(line)).toBeLessThanOrEqual(30)
  }
  expect(lines[0]!.every(segment => !segment.dim)).toBe(true)
})

test('GoalStatusItem renders the plan title in normal color and only the elapsed time dim', async () => {
  const goal = setGoal('Implement the approved plan: Ship it', {
    sessionId: SESSION,
    kind: 'plan',
    title: 'Ship it',
  })
  const savedChalkLevel = chalk.level
  chalk.level = 3
  let cleanup: (() => void) | null = null
  try {
    const frame = Promise.withResolvers<string>()
    let output = ''
    const stdout = new Writable({
      write(chunk, _encoding, done) {
        output += chunk.toString()
        done()
      },
    }) as NodeJS.WriteStream
    const stdin = Object.assign(new PassThrough(), {
      isTTY: true,
      isRaw: false,
      setRawMode: () => {},
      ref: () => {},
      unref: () => {},
    }) as unknown as NodeJS.ReadStream
    const app = renderSync(<GoalStatusItem goal={goal} />, {
      stdout,
      stdin,
      patchConsole: false,
      exitOnCtrlC: false,
      onFrame() {
        if (output !== '') frame.resolve(output)
        output = ''
      },
    })
    cleanup = () => app.unmount()

    const cells = glyphs(await frame.promise)
    const joined = cells.map(cell => cell.text).join('')
    const titleStart = joined.indexOf('Ship it')
    expect(titleStart).toBeGreaterThanOrEqual(0)
    expect(cells.slice(titleStart, titleStart + 'Ship it'.length)).toEqual(
      glyphs('Ship it'),
    )

    const open = joined.indexOf('(', titleStart)
    const close = joined.indexOf(')', open)
    expect(open).toBeGreaterThan(titleStart)
    expect(close).toBeGreaterThan(open)
    const timeText = joined.slice(open, close + 1)
    expect(cells.slice(open, close + 1)).toEqual(
      glyphs(colorize(timeText, getTheme('dark').inactive, 'foreground')),
    )
  } finally {
    cleanup?.()
    chalk.level = savedChalkLevel
  }
})
