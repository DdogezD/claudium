import { expect, test } from 'bun:test'
import { PassThrough, Writable } from 'node:stream'
import { renderSync } from '../ink/root.js'
import instances from '../ink/instances.js'
import { Box } from '../ink.js'
import { ContextVisualization } from './ContextVisualization.js'
import type { ContextData } from '../utils/analyzeContext.js'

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

function screenLines(ink: any): string[] {
  const s = ink.frontFrame.screen
  const out: string[] = []
  for (let y = 0; y < s.height; y++) {
    let line = ''
    for (let x = 0; x < s.width; x++) {
      line += s.charPool.get(s.cells[(y * s.width + x) * 2])
    }
    out.push(line.trimEnd())
  }
  return out
}

const SQUARE_GLYPHS = ['⛀', '⛁', '⛶', '⛝']

function countSquares(line: string): number {
  let n = 0
  for (const ch of line) {
    if (SQUARE_GLYPHS.includes(ch)) n++
  }
  return n
}

test('grid renders as an even rectangle aligned to the legend height', async () => {
  const categories: ContextData['categories'] = [
    { name: 'System prompt', tokens: 2300, color: 'inactive' },
    { name: 'System tools', tokens: 6200, color: 'inactive' },
    { name: 'MCP tools', tokens: 152, color: 'permission' },
    { name: 'Memory files', tokens: 120, color: 'permission' },
    { name: 'Skills', tokens: 430, color: 'permission' },
    { name: 'Messages', tokens: 8400, color: 'purple_FOR_SUBAGENTS_ONLY' },
    { name: 'Free space', tokens: 949398, color: 'promptBorder' },
    { name: 'Autocompact buffer', tokens: 33000, color: 'inactive' },
  ]
  // Shape produced by analyzeContext: 11 legend rows × 10 columns; System tools
  // and Messages get one square each, Free space 104, Autocompact 4.
  const squares = [
    { categoryName: 'System tools', fullness: 0.62 },
    { categoryName: 'Messages', fullness: 0.84 },
    ...Array.from({ length: 104 }, () => ({
      categoryName: 'Free space',
      fullness: 1,
    })),
    ...Array.from({ length: 4 }, () => ({
      categoryName: 'Autocompact buffer',
      fullness: 1,
    })),
  ]
  const gridRows: ContextData['gridRows'] = []
  for (let i = 0; i < squares.length; i += 10) {
    gridRows.push(
      squares.slice(i, i + 10).map(sq => ({
        color: 'inactive' as const,
        isFilled: true,
        categoryName: sq.categoryName,
        tokens: 0,
        percentage: 0,
        squareFullness: sq.fullness,
      })),
    )
  }
  expect(gridRows.length).toBe(11)

  const data: ContextData = {
    categories,
    totalTokens: 17602,
    maxTokens: 1_000_000,
    rawMaxTokens: 1_000_000,
    percentage: 2,
    gridRows,
    model: 'qoder/kimi-k3.2-flash',
    memoryFiles: [],
    mcpTools: [],
    agents: [],
    isAutoCompactEnabled: true,
    apiUsage: null,
  }

  const stdout = makeStdout(120, 40)
  const app = renderSync(
    <Box flexDirection="column" width="100%">
      <ContextVisualization data={data} />
    </Box>,
    { stdout, stdin: makeStdin(), patchConsole: false, exitOnCtrlC: false },
  )
  try {
    await Bun.sleep(150)
    const lines = screenLines(instances.get(stdout) as any)
    const gridLineIdx = lines
      .map((l, i) => ({ l, i }))
      .filter(({ l }) => countSquares(l) > 0)
    // 11 grid rows only (legend rows may also contain a square glyph, so
    // restrict to lines that look like grid rows: start with a square).
    const gridRowsOnScreen = gridLineIdx.filter(({ l }) =>
      SQUARE_GLYPHS.includes(l.trimStart()[0] ?? ''),
    )
    expect(gridRowsOnScreen.length).toBe(11)
    for (const { l } of gridRowsOnScreen) {
      const gridPart = l.split('  ')[0]!
      expect(countSquares(gridPart)).toBe(10)
    }
    // Bottom grid row lines up with the legend's last row.
    const lastGridRow = gridRowsOnScreen[gridRowsOnScreen.length - 1]!.i
    const autoRow = lines.findIndex(l => l.includes('Autocompact buffer'))
    expect(autoRow).toBe(lastGridRow)
  } finally {
    app.unmount()
  }
}, 15_000)
