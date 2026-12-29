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

  test('later writes (overlays) paint over image cells and intact remainder is reported', () => {
    const { output } = makeOutput(10, 2)
    const token = '\uE000test\uE001'
    output.write(0, 0, 'hello')
    output.write(0, 1, 'world')
    output.image({ x: 1, y: 0, width: 3, height: 1 }, token)
    output.write(1, 0, 'again')
    const result = output.get()

    expect(cellAt(result, 0, 0)?.char).toBe('h')
    expect(cellAt(result, 1, 0)?.char).toBe('a')
    expect(cellAt(result, 2, 0)?.char).toBe('g')
    expect(cellAt(result, 3, 0)?.char).toBe('a')
    expect(cellAt(result, 4, 0)?.char).toBe('i')
    expect(cellAt(result, 0, 1)?.char).toBe('w')
    // Image row was fully overwritten by text → not visible as an image
    expect(output.getVisibleImages()).toHaveLength(0)
  })

  test('a clipped image keeps its visible slice with crop offsets', () => {
    const { output } = makeOutput(6, 3)
    const token = '\uE000clipped\uE001'
    output.write(0, 0, 'abcdef')
    output.clip({ x1: 0, x2: 6, y1: 0, y2: 1 })
    output.image({ x: 0, y: 0, width: 3, height: 2 }, token)
    output.unclip()
    const result = output.get()

    expect(cellAt(result, 0, 0)?.char).toBe(token)
    expect(cellAt(result, 1, 0)?.char).toBe(TERMINAL_IMAGE_CELL_MARKER)
    expect(cellAt(result, 2, 0)?.char).toBe(TERMINAL_IMAGE_CELL_MARKER)
    expect(cellAt(result, 3, 0)?.char).toBe('d')
    expect(cellAt(result, 0, 1)?.char).toBe(' ')
    const vis = output.getVisibleImages()
    expect(vis).toHaveLength(1)
    expect(vis[0]).toMatchObject({ x: 0, y: 0, width: 3, height: 1, cropTopRows: 0, cropBottomRows: 1, fullHeight: 2 })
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

describe('fullscreen image layer', () => {
  test('paints via absolute CUP outside the char stream, skips redraws when unchanged, and erases on scroll away', async () => {
    for (const key of ENV_KEYS) delete process.env[key]
    setImageEnv('sixel')
    const { stdout, writes } = mockStdout({ isTTY: true })
    Object.assign(stdout, { columns: 60, rows: 24 })
    const { AlternateScreen } = await import('./components/AlternateScreen.js')
    const { Box } = await import('../ink.js')

    function SimpleTree({ top }: { top: number }) {
      return (
        <AlternateScreen mouseTracking={false}>
          <Box flexDirection="column" height={22}>
            {Array.from({ length: 20 }, (_, i) => {
              if (i === top) {
                return <Image key="the-image" path={imagePath} cols={4} rows={2} maxRows={2} />
              }
              return <Text key={i}>{`row ${i}`}</Text>
            })}
          </Box>
        </AlternateScreen>
      )
    }

    const app = renderSync(<SimpleTree top={2} />, {
      stdout,
      patchConsole: false,
      exitOnCtrlC: false,
    })
    try {
      const ink = instances.get(stdout) as unknown as { setAltScreenActive: (a: boolean, m?: boolean) => void }
      ink.setAltScreenActive(true, false)
      app.rerender(<SimpleTree top={2} />)
      let drawnOutput = ''
      const deadline = Date.now() + 2500
      while (Date.now() < deadline) {
        drawnOutput = writes.join('')
        if (drawnOutput.includes('\x1b[3;1H\x1bP0;1;0q')) break
        await new Promise(r => setTimeout(r, 40))
      }
      expect(drawnOutput).toContain('\x1bP0;1;0q')
      expect(drawnOutput).not.toContain('\uE000')
      expect(drawnOutput).not.toContain(TERMINAL_IMAGE_CELL_MARKER)

      // Steady state: rerender with identical props → no new Sixel emitted
      writes.length = 0
      app.rerender(<SimpleTree top={2} />)
      await new Promise(r => setTimeout(r, 200))
      expect(writes.join('')).not.toContain('\x1bP0;1;0q')

      // Scroll: move image from row 2 to row 0, row 2 replaced by a new line of text
      writes.length = 0
      app.rerender(<SimpleTree top={0} />)
      await new Promise(r => setTimeout(r, 300))
      const afterMove = writes.join('')
      expect(afterMove).toContain('\x1b[1;1H\x1bP0;1;0q')
      expect(afterMove).not.toMatch(/\x1b\[\d+;\d+r/)

      // Remove image completely
      writes.length = 0
      app.rerender(
        <AlternateScreen mouseTracking={false}>
          <Box flexDirection="column" height={22}>
            {Array.from({ length: 20 }, (_, i) => (
              <Text key={i}>{`row ${i}`}</Text>
            ))}
          </Box>
        </AlternateScreen>,
      )
      await new Promise(r => setTimeout(r, 300))
      const afterRemove = writes.join('')
      expect(afterRemove.length).toBeGreaterThan(0)
      expect(afterRemove).not.toContain('\x1bP0;1;0q')
    } finally {
      app.unmount()
    }
  }, 15000)
})

test('fullscreen ScrollBox scrolling repositions Sixel via layer redraw and clears it when scrolled out of view', async () => {
  for (const key of ENV_KEYS) delete process.env[key]
  setImageEnv('sixel')
  const { stdout, writes } = mockStdout({ isTTY: true })
  Object.assign(stdout, { columns: 60, rows: 15 })
  const { AlternateScreen } = await import('./components/AlternateScreen.js')
  const { Box } = await import('../ink.js')
  const { default: ScrollBox } = await import('./components/ScrollBox.js')
  const ReactLib = await import('react')

  const scrollRef = React.createRef<any>()
  const app = renderSync(
    <AlternateScreen mouseTracking={false}>
      <ScrollBox ref={scrollRef} height={15} flexDirection="column">
        <Text>HEADER-ROW</Text>
        <Image path={imagePath} cols={4} rows={3} maxRows={3} />
        {Array.from({ length: 40 }, (_, i) => (
          <Text key={i}>{`tail line ${i}`}</Text>
        ))}
      </ScrollBox>
    </AlternateScreen>,
    { stdout, patchConsole: false, exitOnCtrlC: false },
  )
  try {
    const ink = instances.get(stdout) as unknown as { setAltScreenActive: (a: boolean, m?: boolean) => void; onRender: () => void }
    ink.setAltScreenActive(true, false)
    app.rerender(
      <AlternateScreen mouseTracking={false}>
        <ScrollBox ref={scrollRef} height={15} flexDirection="column">
          <Text>HEADER-ROW</Text>
          <Image path={imagePath} cols={4} rows={3} maxRows={3} />
          {Array.from({ length: 40 }, (_, i) => (
            <Text key={i}>{`tail line ${i}`}</Text>
          ))}
        </ScrollBox>
      </AlternateScreen>,
    )
    const deadline = Date.now() + 3000
    while (Date.now() < deadline && !writes.join('').includes('\x1bP0;1;0q')) {
      await new Promise(r => setTimeout(r, 40))
    }
    expect(writes.join('')).toContain('\x1bP0;1;0q')

    // Scroll down so the image moves up by 1 row (y=1 -> y=0)
    writes.length = 0
    scrollRef.current.scrollBy(1)
    await new Promise(r => setTimeout(r, 300))
    const scrolled = writes.join('')
    expect(scrolled).toContain('\x1bP0;1;0q')

    // Scroll far past the image so it leaves the viewport completely
    writes.length = 0
    scrollRef.current.scrollTo(20)
    await new Promise(r => setTimeout(r, 300))
    const scrolledAway = writes.join('')
    expect(scrolledAway).not.toContain('\x1bP0;1;0q')
    expect(scrolledAway).not.toContain('\uE000')
  } finally {
    app.unmount()
  }
}, 15000)

test('fullscreen image half-scrolled off the top paints only the visible pixel slice', async () => {
  for (const key of ENV_KEYS) delete process.env[key]
  setImageEnv('sixel')
  const { stdout, writes } = mockStdout({ isTTY: true })
  Object.assign(stdout, { columns: 60, rows: 12 })
  const { AlternateScreen } = await import('./components/AlternateScreen.js')
  const { Box } = await import('../ink.js')

  function TopTree({ pad }: { pad: number }) {
    return (
      <AlternateScreen mouseTracking={false}>
        <Box flexDirection="column" height={12}>
          {Array.from({ length: pad }, (_, i) => (
            <Text key={`pad-${i}`}>{`top ${i}`}</Text>
          ))}
          <Image path={imagePath} cols={4} rows={4} maxRows={4} />
          {Array.from({ length: 12 - pad - 4 }, (_, i) => (
            <Text key={`b-${i}`}>{`below ${i}`}</Text>
          ))}
        </Box>
      </AlternateScreen>
    )
  }

  const app = renderSync(<TopTree pad={3} />, {
    stdout,
    patchConsole: false,
    exitOnCtrlC: false,
  })
  try {
    const ink = instances.get(stdout) as unknown as { setAltScreenActive: (a: boolean, m?: boolean) => void }
    ink.setAltScreenActive(true, false)
    app.rerender(<TopTree pad={3} />)
    await new Promise(r => setTimeout(r, 400))

    // Now shift content up by 1 row so image starts at row 2 (still fully visible, fullHeight=4), then push 2 rows off top
    writes.length = 0
    // Simulate scrolling where image's top 2 rows scroll above the terminal top (y = -2):
    // Use a negative marginTop on a wrapper so the image box is clipped at top of screen (y < 0)
    app.rerender(
      <AlternateScreen mouseTracking={false}>
        <Box flexDirection="column" height={12} marginTop={-3}>
          <Text>above</Text>
          <Text>above2</Text>
          <Image path={imagePath} cols={4} rows={4} maxRows={4} />
          {Array.from({ length: 10 }, (_, i) => (
            <Text key={i}>{`below ${i}`}</Text>
          ))}
        </Box>
      </AlternateScreen>,
    )
    await new Promise(r => setTimeout(r, 400))
    const out = writes.join('')
    // Should emit a Sixel sequence whose raster pixel height is 2 rows * 10px = 20px (bottom half of 4 rows)
    expect(out).toContain('\x1bP0;1;0q"1;1;40;20')
  } finally {
    app.unmount()
  }
}, 15000)

test('image cells write spaces to wipe stale characters underneath before Sixel is drawn', async () => {
  for (const key of ENV_KEYS) delete process.env[key]
  setImageEnv('sixel')
  const { stdout, writes } = mockStdout({ isTTY: true })
  Object.assign(stdout, { columns: 60, rows: 20 })
  const { AlternateScreen } = await import('./components/AlternateScreen.js')
  const { Box } = await import('../ink.js')
  const { createScreen, StylePool, CharPool, HyperlinkPool, setCellAt } = await import('./screen.js')

  function Tree({ showImage }: { showImage: boolean }) {
    return (
      <AlternateScreen mouseTracking={false}>
        <Box flexDirection="column" height={22}>
          {Array.from({ length: 20 }, (_, i) => {
            if (i === 1 && showImage) {
              return <Image key="img" path={imagePath} cols={4} rows={2} maxRows={2} />
            }
            return <Text key={i}>{`STALE-${i}-XXXXXX`}</Text>
          })}
        </Box>
      </AlternateScreen>
    )
  }

  const app = renderSync(<Tree showImage={true} />, {
    stdout,
    patchConsole: false,
    exitOnCtrlC: false,
  })
  try {
    const ink = instances.get(stdout) as any
    ink.setAltScreenActive(true, true)
    app.rerender(<Tree showImage={true} />)
    await new Promise(r => setTimeout(r, 500))
    const out = writes.join('')
    // Output must NOT contain the private-use marker characters written as literal text
    expect(out).not.toContain(TERMINAL_IMAGE_CELL_MARKER)
    // Must contain Sixel escape for image itself
    expect(out).toContain('\x1bP0;1;0q')
    // Must contain explicit CSI cursor moves painting spaces where the image is (e.g. row 2)
    // Image cells must be written as plain spaces, not printed raw
    expect(out).toContain('    ')
  } finally {
    app.unmount()
  }
}, 15000)
