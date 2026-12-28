import {
  computeTerminalImageLayout,
  type EncodedTerminalImage,
  type TerminalImageEncodeOptions,
  type TerminalImageInput,
  type TerminalImageLayoutOptions,
  type TerminalImageProtocol,
} from './terminalImage.js'

const ST = '\x1b\\'
const SIXEL_EMPTY = '?'
const KITTY_CHUNK_SIZE = 4096

type RGB = [number, number, number]
type RGBAImage = {
  width: number
  height: number
  data: Uint8Array | Uint8ClampedArray
}

// Deterministic 6x6x6 color cube (216) plus 40 grays = 256 registers.
const CUBE_LEVELS = [0, 51, 102, 153, 204, 255] as const
const CUBE_COLORS: RGB[] = []
for (let r = 0; r < 6; r++) {
  for (let g = 0; g < 6; g++) {
    for (let b = 0; b < 6; b++) {
      CUBE_COLORS.push([CUBE_LEVELS[r]!, CUBE_LEVELS[g]!, CUBE_LEVELS[b]!])
    }
  }
}
const GRAY_START = CUBE_COLORS.length
const GRAY_LEVELS: number[] = []
for (let i = 0; i < 40; i++) {
  GRAY_LEVELS.push(Math.round((i * 255) / 39))
}
const PALETTE: RGB[] = [
  ...CUBE_COLORS,
  ...GRAY_LEVELS.map(v => [v, v, v] as RGB),
]

function parseBackground(
  background: string | [number, number, number] | undefined,
): RGB | null {
  if (background === undefined) return null
  if (Array.isArray(background)) {
    return [
      clampByte(background[0]),
      clampByte(background[1]),
      clampByte(background[2]),
    ]
  }
  const hex = background.trim().replace(/^#/, '')
  if (hex.length === 3) {
    return [
      parseInt(hex[0]! + hex[0]!, 16),
      parseInt(hex[1]! + hex[1]!, 16),
      parseInt(hex[2]! + hex[2]!, 16),
    ]
  }
  if (hex.length === 6) {
    return [
      parseInt(hex.slice(0, 2), 16),
      parseInt(hex.slice(2, 4), 16),
      parseInt(hex.slice(4, 6), 16),
    ]
  }
  return null
}

function clampByte(n: number | undefined): number {
  if (n === undefined || !Number.isFinite(n)) return 0
  return Math.max(0, Math.min(255, Math.round(n)))
}

async function loadResizedImage(
  input: TerminalImageInput,
  layout: TerminalImageLayoutOptions,
): Promise<{ image: RGBAImage; layout: ReturnType<typeof computeTerminalImageLayout> }> {
  const { Jimp } = await import('jimp')
  const image = await Jimp.read(
    Buffer.isBuffer(input) ? input : Buffer.from(input),
  )
  const originalWidth = image.bitmap.width
  const originalHeight = image.bitmap.height
  const computed = computeTerminalImageLayout(originalWidth, originalHeight, layout)

  if (
    image.bitmap.width !== computed.pixelWidth ||
    image.bitmap.height !== computed.pixelHeight
  ) {
    image.resize({ w: computed.pixelWidth, h: computed.pixelHeight })
  }

  return {
    image: {
      width: image.bitmap.width,
      height: image.bitmap.height,
      data: image.bitmap.data,
    },
    layout: computed,
  }
}

function toEncoded(
  protocol: TerminalImageProtocol,
  data: string,
  layout: ReturnType<typeof computeTerminalImageLayout>,
  pixelWidth: number,
  pixelHeight: number,
): EncodedTerminalImage {
  return {
    protocol,
    data,
    sequence: data,
    cols: layout.cols,
    rows: layout.rows,
    pixelWidth,
    pixelHeight,
    width: layout.cols,
    height: layout.rows,
    cellWidth: layout.cellWidth,
    cellHeight: layout.cellHeight,
  }
}

// -- Sixel -------------------------------------------------------------------

function nearestPaletteIndex(r: number, g: number, b: number): number {
  const ri = Math.round((r / 255) * 5)
  const gi = Math.round((g / 255) * 5)
  const bi = Math.round((b / 255) * 5)
  const cubeIndex = ri * 36 + gi * 6 + bi
  const cr = CUBE_LEVELS[ri]!
  const cg = CUBE_LEVELS[gi]!
  const cb = CUBE_LEVELS[bi]!
  const cubeError =
    (r - cr) * (r - cr) + (g - cg) * (g - cg) + (b - cb) * (b - cb)

  const avg = (r + g + b) / 3
  let bestGrayIndex = 0
  let bestGrayDiff = Infinity
  for (let i = 0; i < GRAY_LEVELS.length; i++) {
    const diff = Math.abs(GRAY_LEVELS[i]! - avg)
    if (diff < bestGrayDiff) {
      bestGrayDiff = diff
      bestGrayIndex = i
    }
  }
  const gv = GRAY_LEVELS[bestGrayIndex]!
  const grayError =
    (r - gv) * (r - gv) + (g - gv) * (g - gv) + (b - gv) * (b - gv)

  if (grayError < cubeError) {
    return GRAY_START + bestGrayIndex
  }
  return cubeIndex
}

function rleSixelLine(chars: string): string {
  let out = ''
  let runChar = ''
  let runLength = 0
  const flush = () => {
    if (runLength === 0) return
    if (runLength >= 3) {
      out += `!${runLength}${runChar}`
    } else {
      out += runChar.repeat(runLength)
    }
  }
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i]!
    if (ch === runChar) {
      runLength++
    } else {
      flush()
      runChar = ch
      runLength = 1
    }
  }
  flush()
  return out
}

function encodeSixelPixels(
  image: RGBAImage,
  options: TerminalImageEncodeOptions,
  layout: ReturnType<typeof computeTerminalImageLayout>,
): string {
  const width = image.width
  const height = image.height
  const alphaThreshold = options.alphaThreshold ?? 128
  const background = parseBackground(options.background)
  const data = image.data

  // Per-pixel palette register index; -1 = transparent / not painted.
  const pixels = new Int16Array(width * height)
  pixels.fill(-1)
  const used = new Uint8Array(PALETTE.length)

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 4
      const r = data[o] ?? 0
      const g = data[o + 1] ?? 0
      const b = data[o + 2] ?? 0
      const a = data[o + 3] ?? 255
      if (a < alphaThreshold) {
        if (background) {
          const idx = nearestPaletteIndex(background[0], background[1], background[2])
          pixels[y * width + x] = idx
          used[idx] = 1
        }
        continue
      }
      // Composite semi-transparent pixels over the optional background.
      let rr = r
      let gg = g
      let bb = b
      if (background && a < 255) {
        const alpha = a / 255
        rr = Math.round(r * alpha + background[0] * (1 - alpha))
        gg = Math.round(g * alpha + background[1] * (1 - alpha))
        bb = Math.round(b * alpha + background[2] * (1 - alpha))
      }
      const idx = nearestPaletteIndex(rr, gg, bb)
      pixels[y * width + x] = idx
      used[idx] = 1
    }
  }

  let out = `\x1bP0;1;0q"1;1;${width};${height}`

  const usedIndices: number[] = []
  for (let i = 0; i < PALETTE.length; i++) {
    if (!used[i]) continue
    usedIndices.push(i)
    const [r, g, b] = PALETTE[i]!
    const rp = Math.round((r * 100) / 255)
    const gp = Math.round((g * 100) / 255)
    const bp = Math.round((b * 100) / 255)
    out += `#${i};2;${rp};${gp};${bp}`
  }

  const bandCount = Math.ceil(height / 6)
  for (let band = 0; band < bandCount; band++) {
    const y0 = band * 6
    const planeStrings: string[] = []
    for (const colorIndex of usedIndices) {
      const chars: string[] = []
      let hasPixel = false
      for (let x = 0; x < width; x++) {
        let bits = 0
        for (let dy = 0; dy < 6; dy++) {
          const y = y0 + dy
          if (y >= height) break
          if (pixels[y * width + x] === colorIndex) {
            bits |= 1 << dy
          }
        }
        if (bits !== 0) hasPixel = true
        chars.push(String.fromCharCode(63 + bits))
      }
      if (!hasPixel) continue
      planeStrings.push(`#${colorIndex}${rleSixelLine(chars.join(''))}`)
    }
    if (planeStrings.length > 0) {
      out += planeStrings.join('$')
    }
    if (band < bandCount - 1) {
      out += '-'
    }
  }

  out += ST
  // Return through the layout so the signature keeps the layout available if
  // future options (e.g. raster aspect) need it.
  void layout
  return out
}

export async function encodeSixel(
  input: TerminalImageInput,
  options: TerminalImageEncodeOptions = {},
): Promise<EncodedTerminalImage> {
  const { image, layout } = await loadResizedImage(input, options)
  const data = encodeSixelPixels(image, options, layout)
  return toEncoded('sixel', data, layout, image.width, image.height)
}

// -- PNG helper --------------------------------------------------------------

async function encodeResizedPng(
  input: TerminalImageInput,
  layoutOptions: TerminalImageLayoutOptions,
): Promise<{
  png: Buffer
  layout: ReturnType<typeof computeTerminalImageLayout>
}> {
  const { Jimp } = await import('jimp')
  const image = await Jimp.read(
    Buffer.isBuffer(input) ? input : Buffer.from(input),
  )
  const layout = computeTerminalImageLayout(
    image.bitmap.width,
    image.bitmap.height,
    layoutOptions,
  )
  if (
    image.bitmap.width !== layout.pixelWidth ||
    image.bitmap.height !== layout.pixelHeight
  ) {
    image.resize({ w: layout.pixelWidth, h: layout.pixelHeight })
  }
  const png = await image.getBuffer('image/png')
  return { png, layout }
}

// -- Kitty -------------------------------------------------------------------

export async function encodeKitty(
  input: TerminalImageInput,
  options: TerminalImageEncodeOptions = {},
): Promise<EncodedTerminalImage> {
  const { png, layout } = await encodeResizedPng(input, options)
  const payload = png.toString('base64')
  const chunks: string[] = []
  for (let i = 0; i < payload.length; i += KITTY_CHUNK_SIZE) {
    chunks.push(payload.slice(i, i + KITTY_CHUNK_SIZE))
  }
  if (chunks.length === 0) chunks.push('')

  let data = ''
  for (let i = 0; i < chunks.length; i++) {
    const more = i < chunks.length - 1 ? 1 : 0
    if (i === 0) {
      data += `\x1b_Ga=T,f=100,t=d,c=${layout.cols},r=${layout.rows},q=2,m=${more};${chunks[i]}${ST}`
    } else {
      data += `\x1b_Gm=${more};${chunks[i]}${ST}`
    }
  }
  return toEncoded('kitty', data, layout, layout.pixelWidth, layout.pixelHeight)
}

// -- iTerm2 ------------------------------------------------------------------

export async function encodeITerm2(
  input: TerminalImageInput,
  options: TerminalImageEncodeOptions = {},
): Promise<EncodedTerminalImage> {
  const { png, layout } = await encodeResizedPng(input, options)
  const payload = png.toString('base64')
  const data = `\x1b]1337;File=inline=1;width=${layout.cols};height=${layout.rows};preserveAspectRatio=1:${payload}${ST}`
  return toEncoded('iterm2', data, layout, layout.pixelWidth, layout.pixelHeight)
}

export const encodeIterm2 = encodeITerm2
