import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import { Jimp } from 'jimp'
import React from 'react'
import { mkdtemp, rm, writeFile } from 'fs/promises'
import { tmpdir } from 'os'
import { join } from 'node:path'
import { Writable } from 'node:stream'
import Text from './components/Text.js'
import Image, { clearTerminalImageCache } from './components/Image.js'
import instances from './instances.js'
import Output from './output.js'
import { renderSync } from './root.js'
import {
  cellAt,
  CellWidth,
  CharPool,
  createScreen,
  HyperlinkPool,
  StylePool,
} from './screen.js'
import { writeDiffToTerminal } from './terminal.js'
import {
  clearTerminalImageRegistry,
  registerTerminalImage,
  resetTerminalImageSupport,
  TERMINAL_IMAGE_CELL_MARKER,
} from '../utils/terminalImage.js'

const ENV_KEYS = [
  'CLAUDIUM_TERMINAL_IMAGES',
  'CLAUDE_CODE_FORCE_TERMINAL_IMAGES',
  'TMUX',
  'STY',
  'WT_SESSION',
  'KITTY_WINDOW_ID',
  'TERM',
  'TERM_PROGRAM',
] as const

const savedEnv = new Map<string, string | undefined>()
let tempDir = ''
let imagePath = ''

function setImageEnv(value: string | undefined): void {
  if (value === undefined) delete process.env.CLAUDIUM_TERMINAL_IMAGES
  else process.env.CLAUDIUM_TERMINAL_IMAGES = value
}

beforeAll(async () => {
  for (const key of ENV_KEYS) savedEnv.set(key, process.env[key])
  tempDir = await mkdtemp(join(tmpdir(), 'claudium-terminal-image-'))
  imagePath = join(tempDir, 'test.png')
  const image = new Jimp({ width: 20, height: 20, color: 0xff0000ff })
  await writeFile(imagePath, await image.getBuffer('image/png'))
})

afterAll(async () => {
  for (const [key, value] of savedEnv) {
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
  savedEnv.clear()
  if (tempDir) await rm(tempDir, { recursive: true, force: true })
})

afterEach(() => {
  resetTerminalImageSupport()
  clearTerminalImageRegistry()
  clearTerminalImageCache()
  for (const key of ENV_KEYS) process.env[key] = savedEnv.get(key)
})

function mockStdout(options: { isTTY: boolean | undefined }): {
  stdout: NodeJS.WriteStream
  writes: string[]
} {
  const writes: string[] = []
  const stdout = Object.assign(
    new Writable({
      write(chunk, _encoding, done) {
        writes.push(chunk.toString())
        done()
      },
    }),
    { columns: 40, rows: 10, isTTY: options.isTTY },
  ) as unknown as NodeJS.WriteStream
  return { stdout, writes }
}

async function waitForScreen(
  stdout: NodeJS.WriteStream,
): Promise<{ screen: Parameters<typeof cellAt>[0] }> {
  for (let i = 0; i < 100; i++) {
    await new Promise(resolve => setTimeout(resolve, 20))
    const ink = instances.get(stdout) as unknown as {
      frontFrame: { screen: Parameters<typeof cellAt>[0] }
    }
    if (ink?.frontFrame?.screen) return ink.frontFrame
  }
  throw new Error('timed out waiting for Ink frame')
}

describe('Image component rendering', () => {
  test('reserves cells and emits a graphics escape when support is on', async () => {
    for (const key of ENV_KEYS) delete process.env[key]
    setImageEnv('sixel')
    const { stdout, writes } = mockStdout({ isTTY: true })

    const app = renderSync(
      <Image path={imagePath} cols={2} rows={1} maxRows={1} />,
      { stdout, patchConsole: false, exitOnCtrlC: false },
    )
    try {
      let anchorCell = ''
      const deadline = Date.now() + 5000
      while (Date.now() < deadline) {
        const frame = await waitForScreen(stdout)
        const cell = cellAt(frame.screen, 0, 0)
        if (cell && cell.char.startsWith('\uE000')) {
          anchorCell = cell.char
          break
        }
        await new Promise(resolve => setTimeout(resolve, 25))
      }
      expect(anchorCell.startsWith('\uE000')).toBe(true)
      const frame = await waitForScreen(stdout)
      expect(frame.screen.width).toBeGreaterThanOrEqual(2)
      expect(cellAt(frame.screen, 1, 0)?.char).toBe(TERMINAL_IMAGE_CELL_MARKER)
      expect(cellAt(frame.screen, 1, 0)?.width).toBe(CellWidth.Narrow)

      const output = writes.join('')
      expect(output).toContain('\x1b7\x1bP0;1;0q')
      expect(output).toContain('\x1b8\x1b[C')
      expect(output).toContain('\x1b[C\x1b[C')
      expect(output).not.toContain(TERMINAL_IMAGE_CELL_MARKER)
      expect(output).not.toContain('\uE000')
    } finally {
      app.unmount()
    }
  })

  test('keeps the fallback when support is off and never reads the image', async () => {
    for (const key of ENV_KEYS) delete process.env[key]
    setImageEnv('off')
    const { stdout, writes } = mockStdout({ isTTY: true })

    const app = renderSync(
      <Image
        path={imagePath}
        cols={2}
        rows={1}
        fallback={<Text>fallback-image-label</Text>}
      />,
      { stdout, patchConsole: false, exitOnCtrlC: false },
    )
    try {
      await new Promise(resolve => setTimeout(resolve, 100))
      const ink = instances.get(stdout) as unknown as {
        frontFrame: { screen: Parameters<typeof cellAt>[0] }
      }
      const screen = ink.frontFrame.screen
      const row = Array.from({ length: 20 }, (_, x) =>
        cellAt(screen, x, 0)?.char ?? '',
      ).join('')
      expect(row).toContain('fallback-image-label')
      expect(writes.join('')).not.toContain('\x1bP')
      expect(writes.join('')).not.toContain('\uE000')
    } finally {
      app.unmount()
    }
  })

  test('falls back when the image path is missing', async () => {
    for (const key of ENV_KEYS) delete process.env[key]
    setImageEnv('sixel')
    const { stdout } = mockStdout({ isTTY: true })

    const app = renderSync(
      <Image
        path={join(tempDir, 'missing.png')}
        cols={2}
        rows={1}
        fallback={<Text>missing-image</Text>}
      />,
      { stdout, patchConsole: false, exitOnCtrlC: false },
    )
    try {
      await new Promise(resolve => setTimeout(resolve, 150))
      const ink = instances.get(stdout) as unknown as {
        frontFrame: { screen: Parameters<typeof cellAt>[0] }
      }
      const screen = ink.frontFrame.screen
      const row = Array.from({ length: 20 }, (_, x) =>
        cellAt(screen, x, 0)?.char ?? '',
      ).join('')
      expect(row).toContain('missing-image')
    } finally {
      app.unmount()
    }
  })
})

describe('Output image operations', () => {
  function makeOutput(width: number, height: number) {
    const stylePool = new StylePool()
    const charPool = new CharPool()
    const hyperlinkPool = new HyperlinkPool()
    const screen = createScreen(width, height, stylePool, charPool, hyperlinkPool)
    const output = new Output({ width, height, stylePool, screen })
    return { output, screen }
  }

  test('image cells win over text and are not overwritten by later writes', () => {
    const { output } = makeOutput(10, 2)
    const token = '\uE000test\uE001'
    output.write(0, 0, 'hello')
    output.write(0, 1, 'world')
    output.image({ x: 1, y: 0, width: 3, height: 1 }, token)
    output.write(1, 0, 'again')
    const result = output.get()

    expect(cellAt(result, 0, 0)?.char).toBe('h')
    expect(cellAt(result, 1, 0)?.char).toBe(token)
    expect(cellAt(result, 2, 0)?.char).toBe(TERMINAL_IMAGE_CELL_MARKER)
    expect(cellAt(result, 3, 0)?.char).toBe(TERMINAL_IMAGE_CELL_MARKER)
    expect(cellAt(result, 4, 0)?.char).toBe('i')
    expect(cellAt(result, 0, 1)?.char).toBe('w')
  })

  test('a clipped image is cleared without leaving a partial anchor', () => {
    const { output } = makeOutput(6, 3)
    const token = '\uE000clipped\uE001'
    output.write(0, 0, 'abcdef')
    output.clip({ x1: 0, x2: 6, y1: 0, y2: 1 })
    output.image({ x: 0, y: 0, width: 3, height: 2 }, token)
    output.unclip()
    const result = output.get()

    for (let x = 0; x < 6; x++) {
      const char = cellAt(result, x, 0)?.char
      expect(char).not.toBe(token)
      expect(char).not.toBe(TERMINAL_IMAGE_CELL_MARKER)
      expect(char).toBe(x < 3 ? ' ' : 'abcdef'[x]!)
    }
  })
})

describe('writeDiffToTerminal image substitution', () => {
  test('substitutes escapes on a TTY and strips sentinels on a pipe', () => {
    const registered = registerTerminalImage({
      protocol: 'sixel',
      data: '\x1bPqSEQ\x1b\\',
      sequence: '\x1bPqSEQ\x1b\\',
      cols: 2,
      rows: 1,
      pixelWidth: 20,
      pixelHeight: 20,
      width: 2,
      height: 1,
      cellWidth: 10,
      cellHeight: 20,
    })
    const diff = [
      {
        type: 'stdout' as const,
        content: `A${registered.token}${TERMINAL_IMAGE_CELL_MARKER}B`,
      },
    ]

    const tty = mockStdout({ isTTY: true })
    writeDiffToTerminal({ stdout: tty.stdout, stderr: tty.stdout }, diff, true)
    expect(tty.writes.join('')).toBe(
      'A\x1b7\x1bPqSEQ\x1b\\\x1b8\x1b[C\x1b[CB',
    )

    const pipe = mockStdout({ isTTY: false })
    writeDiffToTerminal({ stdout: pipe.stdout, stderr: pipe.stdout }, diff, true)
    expect(pipe.writes.join('')).toBe('A  B')

    // Pipes and files report `isTTY` as undefined, not false.
    const unknown = mockStdout({ isTTY: undefined })
    writeDiffToTerminal(
      { stdout: unknown.stdout, stderr: unknown.stdout },
      diff,
      true,
    )
    expect(unknown.writes.join('')).toBe('A  B')
  })
})
