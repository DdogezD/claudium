import { describe, expect, test } from 'bun:test'
import { Jimp } from 'jimp'
import {
  encodeITerm2,
  encodeKitty,
  encodeSixel,
  encodeTerminalImage,
} from './terminalImage.js'

async function makePng(
  width: number,
  height: number,
  color: number,
): Promise<Buffer> {
  const image = new Jimp({ width, height, color })
  return image.getBuffer('image/png')
}

async function makeNoisyPng(width: number, height: number): Promise<Buffer> {
  const image = new Jimp({ width, height, color: 0x000000ff })
  const data = image.bitmap.data
  let seed = 123456789
  for (let i = 0; i < data.length; i += 4) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    data[i] = seed & 0xff
    data[i + 1] = (seed >>> 8) & 0xff
    data[i + 2] = (seed >>> 16) & 0xff
    data[i + 3] = 255
  }
  return image.getBuffer('image/png')
}

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

describe('Sixel encoder', () => {
  test('emits a well formed solid image with palette, RLE, bands and ST', async () => {
    const png = await makePng(10, 10, 0xff0000ff)
    const encoded = await encodeSixel(png, { cols: 2, rows: 1 })

    expect(encoded.protocol).toBe('sixel')
    expect(encoded.cols).toBe(2)
    expect(encoded.rows).toBe(1)
    expect(encoded.pixelWidth).toBe(20)
    expect(encoded.pixelHeight).toBe(20)
    expect(encoded.data.startsWith('\x1bP0;1;0q"1;1;20;20')).toBe(true)
    expect(encoded.data.endsWith('\x1b\\')).toBe(true)
    expect(encoded.data).toContain('#0;2;100;0;0')
    expect(encoded.data).toContain('!20~')
    expect(encoded.data.split('-').length - 1).toBe(3)
    expect(encoded.sequence).toBe(encoded.data)
  })

  test('skips transparent pixels unless a background is provided', async () => {
    const transparent = await makePng(6, 6, 0x00000000)
    const withoutBackground = await encodeSixel(transparent, {
      cols: 1,
      rows: 1,
    })
    expect(withoutBackground.data).not.toContain(';2;')
    expect(withoutBackground.data.endsWith('\x1b\\')).toBe(true)

    const withBackground = await encodeSixel(transparent, {
      cols: 1,
      rows: 1,
      background: '#ff0000',
    })
    expect(withBackground.data).toContain('#0;2;100;0;0')
    expect(withBackground.data).toContain('~')
  })
})


  test('uses an adaptive palette and dithering for rich gradients', async () => {
    const image = new Jimp({ width: 120, height: 80, color: 0xffffffff })
    const data = image.bitmap.data
    for (let y = 0; y < 80; y++) {
      for (let x = 0; x < 120; x++) {
        const o = (y * 120 + x) * 4
        data[o] = Math.round((x / 119) * 255)
        data[o + 1] = Math.round((y / 79) * 255)
        data[o + 2] = Math.round(((x + y) / 198) * 255)
        data[o + 3] = 255
      }
    }
    const png = await image.getBuffer('image/png')
    const encoded = await encodeSixel(png, { cols: 20, rows: 8 })
    const matches = encoded.data.match(/#(\d+);2;(\d+);(\d+);(\d+)/g) ?? []
    expect(matches.length).toBeGreaterThan(100)
    expect(matches.length).toBeLessThanOrEqual(256)
    expect(encoded.data.startsWith('\x1bP0;1;0q')).toBe(true)
    expect(encoded.data.endsWith('\x1b\\')).toBe(true)
  })

describe('Kitty encoder', () => {
  test('splits the PNG payload into <=4096 byte chunks and terminates with m=0', async () => {
    const png = await makeNoisyPng(100, 100)
    const encoded = await encodeKitty(png, { cols: 10, rows: 5 })

    expect(encoded.protocol).toBe('kitty')
    expect(encoded.cols).toBe(10)
    expect(encoded.rows).toBe(5)
    expect(encoded.pixelWidth).toBe(100)
    expect(encoded.pixelHeight).toBe(100)

    const chunks = [
      ...encoded.data.matchAll(/\x1b_G([^;]*);([^\x1b]*)\x1b\\/g),
    ]
    expect(chunks.length).toBeGreaterThan(1)
    for (const chunk of chunks) {
      expect(chunk[2]!.length).toBeGreaterThan(0)
      expect(chunk[2]!.length).toBeLessThanOrEqual(4096)
    }
    expect(chunks[0]![1]).toContain('a=T')
    expect(chunks[0]![1]).toContain('f=100')
    expect(chunks[0]![1]).toContain('t=d')
    expect(chunks[0]![1]).toContain('c=10')
    expect(chunks[0]![1]).toContain('r=5')
    expect(chunks[0]![1]).toContain('q=2')
    expect(chunks[0]![1]).toContain('m=1')
    expect(chunks.at(-1)![1]).toContain('m=0')

    const payload = chunks.map(chunk => chunk[2]).join('')
    const decodedPng = Buffer.from(payload, 'base64')
    expect(decodedPng.subarray(0, 8).equals(PNG_SIGNATURE)).toBe(true)
    const decoded = await Jimp.read(decodedPng)
    expect(decoded.bitmap.width).toBe(100)
    expect(decoded.bitmap.height).toBe(100)
  })
})

describe('iTerm2 encoder', () => {
  test('wraps an inline base64 PNG with cell dimensions', async () => {
    const png = await makePng(20, 20, 0x3366ffff)
    const encoded = await encodeITerm2(png, { cols: 2, rows: 1 })
    const prefix =
      '\x1b]1337;File=inline=1;width=2;height=1;preserveAspectRatio=1:'

    expect(encoded.protocol).toBe('iterm2')
    expect(encoded.data.startsWith(prefix)).toBe(true)
    expect(encoded.data.endsWith('\x1b\\')).toBe(true)
    const payload = encoded.data.slice(prefix.length, -2)
    const decodedPng = Buffer.from(payload, 'base64')
    expect(decodedPng.subarray(0, 8).equals(PNG_SIGNATURE)).toBe(true)
    const decoded = await Jimp.read(decodedPng)
    expect(decoded.bitmap.width).toBe(20)
    expect(decoded.bitmap.height).toBe(20)
  })
})

describe('multiplexer wrapping through encodeTerminalImage', () => {
  test('wraps tmux and screen sequences when forced inside a multiplexer', async () => {
    const png = await makePng(10, 10, 0xffffffff)
    const tmux = await encodeTerminalImage(png, 'sixel', {
      cols: 2,
      rows: 1,
      multiplexer: 'tmux',
    })
    expect(tmux.data.startsWith('\x1bPtmux;\x1b\x1bP0;1;0q')).toBe(true)
    expect(tmux.data.endsWith('\x1b\x1b\\\x1b\\')).toBe(true)
    expect(tmux.sequence).toBe(tmux.data)

    const screen = await encodeTerminalImage(png, 'sixel', {
      cols: 2,
      rows: 1,
      multiplexer: 'screen',
    })
    expect(screen.data.startsWith('\x1bP\x1bP0;1;0q')).toBe(true)
    expect(screen.data.endsWith('\x1b\\\x1b\\')).toBe(true)
  })
})
