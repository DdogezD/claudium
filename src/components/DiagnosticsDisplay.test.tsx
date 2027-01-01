import { expect, test } from 'bun:test'
import chalk from 'chalk'
import { PassThrough, Writable } from 'node:stream'
import { renderSync } from '../ink/root.js'
import instances from '../ink/instances.js'
import { cellAt, type Screen } from '../ink/screen.js'
import { DiagnosticsDisplay } from './DiagnosticsDisplay.js'

;(globalThis as { MACRO?: unknown }).MACRO ??= {
  VERSION: '0.0.0-test',
  BUILD_TIME: 'test',
  PACKAGE_URL: 'test',
}

type InkLike = {
  frontFrame: { screen: Screen }
  stylePool: { get(id: number): Array<{ code: string }> }
}

function screenLines(screen: Screen): string[] {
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

const attachment = {
  type: 'diagnostics',
  files: [
    {
      uri: `file://${process.cwd()}/src/foo.ts`,
      diagnostics: [
        {
          message: 'Type mismatch',
          severity: 'Error',
          range: { start: { line: 0, character: 2 }, end: { line: 0, character: 5 } },
        },
      ],
    },
  ],
} as never

async function renderDiagnostics(verbose: boolean): Promise<{
  lines: string[]
  styleCodesAt: (col: number, row: number) => string
}> {
  const savedChalkLevel = chalk.level
  chalk.level = 3
  const stdout = Object.assign(
    new Writable({
      write(_chunk: unknown, _encoding: unknown, done: () => void) {
        done()
      },
    }),
    { columns: 100, rows: 20, isTTY: true },
  ) as unknown as NodeJS.WriteStream
  const stdin = Object.assign(new PassThrough(), {
    isTTY: true,
    isRaw: false,
    setRawMode: () => {},
    ref: () => {},
    unref: () => {},
  }) as unknown as NodeJS.ReadStream
  const app = renderSync(
    <DiagnosticsDisplay attachment={attachment} verbose={verbose} />,
    { stdout, stdin, patchConsole: false, exitOnCtrlC: false },
  )
  try {
    await new Promise(resolve => setTimeout(resolve, 100))
    const ink = instances.get(stdout) as unknown as InkLike
    const screen = ink.frontFrame.screen
    const stylePool = ink.stylePool
    const lines = screenLines(screen)
    const styleCodesAt = (col: number, row: number): string => {
      const cell = cellAt(screen, col, row)
      return cell
        ? stylePool.get(cell.styleId).map(style => style.code).join('')
        : ''
    }
    return { lines, styleCodesAt }
  } finally {
    app.unmount()
    instances.delete(stdout)
    chalk.level = savedChalkLevel
  }
}

const WARNING_COLOR = '38;2;255;193;7'
const INACTIVE_COLOR = '38;2;153;153;153'

test('diagnostic summary keeps the gutter width without a glyph and uses the warning color', async () => {
  const { lines, styleCodesAt } = await renderDiagnostics(false)
  const text = lines.join('\n')
  expect(text).toMatch(/^ {4}\u00a0Found 1 new diagnostic issue in 1 file/m)
  expect(text).not.toContain('⎿')
  expect(text).not.toContain('🛈')
  const row = lines.findIndex(l => l.includes('Found 1 new diagnostic issue'))
  expect(styleCodesAt(5, row)).toContain(WARNING_COLOR)
  const hintCol = lines[row]!.indexOf('(ctrl+o to expand)')
  expect(hintCol).toBeGreaterThan(0)
  expect(styleCodesAt(hintCol, row)).toContain(INACTIVE_COLOR)
  expect(styleCodesAt(hintCol, row)).not.toContain(WARNING_COLOR)
})

test('verbose diagnostics keep the gutter width without a glyph', async () => {
  const { lines, styleCodesAt } = await renderDiagnostics(true)
  const text = lines.join('\n')
  expect(text).toContain('src/foo.ts (file://):')
  expect(text).toMatch(/^ {4}\u00a0src\/foo\.ts \(file:\/\/\):/m)
  expect(text).toContain('Type mismatch')
  expect(text).not.toContain('⎿')
  expect(text).not.toContain('🛈')
  const row = lines.findIndex(l => l.includes('src/foo.ts (file://):'))
  expect(styleCodesAt(5, row)).toContain(WARNING_COLOR)
})
