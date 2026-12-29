import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { PassThrough, Writable } from 'node:stream'
import React from 'react'
import instances from '../ink/instances.js'
import { renderSync } from '../ink/root.js'
import { ThemeProvider } from './design-system/ThemeProvider.js'
import { AgentProgressLine } from './AgentProgressLine.js'

;(globalThis as { MACRO?: unknown }).MACRO ??= {
  VERSION: '0.0.0-test',
  BUILD_TIME: 'test',
  PACKAGE_URL: 'test',
}

function makeStdout(cols: number, rows: number): NodeJS.WriteStream {
  return Object.assign(
    new Writable({
      write(_c: unknown, _e: unknown, done: () => void) {
        done()
      },
    }),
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

type ScreenLike = {
  width: number
  height: number
  cells: Int32Array
  charPool: { get(id: number): string }
}

function screenLines(stdout: NodeJS.WriteStream): string[] {
  const ink = instances.get(stdout) as unknown as {
    frontFrame: { screen: ScreenLike }
  }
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

async function settle(ms = 200): Promise<void> {
  await new Promise(resolve => setTimeout(resolve, ms))
}

describe('AgentProgressLine', () => {
  const mounted: Array<{ unmount(): void }> = []

  beforeEach(() => {
    process.env.CLAUDE_CODE_NO_FLICKER = '1'
    process.env.NODE_ENV = 'test'
  })

  afterEach(() => {
    for (const app of mounted.splice(0)) {
      app.unmount()
    }
  })

  async function renderAgents(columns: number) {
    const stdout = makeStdout(columns, 24)
    const stdin = makeStdin()
    const app = renderSync(
      <ThemeProvider initialState="dark">
        <AgentProgressLine
          agentType="Explore"
          name="very-long-subagent-name-that-wraps-across-several-lines-in-a-narrow-terminal"
          description="a detailed task description that is also very long and must wrap cleanly inside the right content column without touching the connector rail"
          toolUseCount={3}
          tokens={12500}
          isLast={false}
          isResolved={false}
          isError={false}
          shouldAnimate={false}
          lastToolInfo="Searching for connector rendering logic"
          hideType
        />
        <AgentProgressLine
          agentType="Plan"
          name="final-agent"
          description="second task"
          toolUseCount={1}
          tokens={500}
          isLast={true}
          isResolved={true}
          isError={false}
          shouldAnimate={false}
          lastToolInfo={null}
          hideType
        />
      </ThemeProvider>,
      {
        stdout,
        stdin,
        patchConsole: false,
        exitOnCtrlC: false,
      },
    )
    mounted.push(app)
    await settle(200)
    return screenLines(stdout)
  }

  test('keeps an unbroken vertical rail and clean right column when content wraps', async () => {
    const lines = await renderAgents(40)

    const teeRow = lines.findIndex(l => l.includes('├─'))
    const cornerRow = lines.findIndex(l => l.includes('└─'))
    expect(teeRow).toBeGreaterThanOrEqual(0)
    expect(cornerRow).toBeGreaterThan(teeRow)

    const teeCol = lines[teeRow]!.indexOf('├')
    const cornerCol = lines[cornerRow]!.indexOf('└')
    expect(teeCol).toBe(cornerCol)

    // First agent wraps into multiple rows
    const firstAgentRows = cornerRow - teeRow
    expect(firstAgentRows).toBeGreaterThan(4)

    // Rail is continuous in the tee column on every row between ├─ and └─
    for (let y = teeRow + 1; y < cornerRow; y++) {
      expect(lines[y]![teeCol]).toBe('│')
    }

    // Wrapped continuation lines start at or right of the content column
    const contentCol = teeCol + 4
    for (let y = teeRow; y < lines.length; y++) {
      const line = lines[y]!
      if (!line.trim()) continue
      if (y === teeRow) {
        expect(line.slice(teeCol, teeCol + 2)).toBe('├─')
      } else if (y < cornerRow) {
        expect(line[teeCol]).toBe('│')
      } else {
        expect(line[teeCol]).not.toBe('│')
      }
      expect(line.slice(contentCol).trim().length).toBeGreaterThan(0)
      // Characters between rail and content column (excluding tree branch tip) are spaces
      if (y !== teeRow) {
        expect(line.slice(teeCol + 2, contentCol).trim()).toBe('')
      }
    }

    // No rail below the last agent's content
    const nonEmptyRows = lines
      .map((l, i) => ({ l, i }))
      .filter(({ l }) => l.trim().length > 0)
      .map(({ i }) => i)
    const lastNonEmpty = nonEmptyRows[nonEmptyRows.length - 1]!
    for (let y = cornerRow; y <= lastNonEmpty; y++) {
      expect(lines[y]![teeCol]).not.toBe('│')
    }
  })

  test('preserves status text and tool count info without overlapping connectors', async () => {
    const lines = await renderAgents(40)
    const joined = lines.join('\n')
    expect(joined.replace(/[\s│]/g, '')).toContain('3tooluses')
    expect(joined.replace(/[\s│]/g, '')).toContain('Searchingfor')
    expect(joined).toContain('Done')
  })
})
