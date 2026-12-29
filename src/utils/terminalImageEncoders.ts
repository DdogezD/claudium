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

const MAX_SIXEL_COLORS = 256

type WeightedPoint = { r: number; g: number; b: number; sr: number; sg: number; sb: number; weight: number }

type ColorBox = {
  items: WeightedPoint[]
  minR: number; maxR: number
  minG: number; maxG: number
  minB: number; maxB: number
  weight: number
}

function makeBox(items: WeightedPoint[]): ColorBox {
  let minR = 255, maxR = 0, minG = 255, maxG = 0, minB = 255, maxB = 0, weight = 0
  for (const it of items) {
    if (it.r < minR) minR = it.r
    if (it.r > maxR) maxR = it.r
    if (it.g < minG) minG = it.g
    if (it.g > maxG) maxG = it.g
    if (it.b < minB) minB = it.b
    if (it.b > maxB) maxB = it.b
    weight += it.weight
  }
  return { items, minR, maxR, minG, maxG, minB, maxB, weight }
}

/**
 * Weighted median-cut over a 5-bit-per-channel color histogram: splits the
 * box with the largest weighted color volume along its widest channel, then
 * averages each box into a palette entry. Fast (histogram-sized boxes) and
 * allocates more of the 256 registers to dominant colors.
 */
export function buildAdaptivePalette(
  rgbs: Array<[number, number, number]>,
  maxColors = MAX_SIXEL_COLORS,
): RGB[] {
  if (rgbs.length === 0) return []
  const hist = new Map<number, WeightedPoint>()
  for (const c of rgbs) {
    const key = ((c[0] >> 3) << 10) | ((c[1] >> 3) << 5) | (c[2] >> 3)
    const existing = hist.get(key)
    if (existing) {
      existing.weight++
      existing.sr += c[0]
      existing.sg += c[1]
      existing.sb += c[2]
    } else {
      hist.set(key, {
        r: ((c[0] >> 3) << 3) + 4,
        g: ((c[1] >> 3) << 3) + 4,
        b: ((c[2] >> 3) << 3) + 4,
        sr: c[0],
        sg: c[1],
        sb: c[2],
        weight: 1,
      })
    }
  }
  let boxes: ColorBox[] = [makeBox([...hist.values()])]
  while (boxes.length < maxColors) {
    let bestIdx = -1
    let bestScore = -1
    for (let i = 0; i < boxes.length; i++) {
      const b = boxes[i]!
      const rRange = b.maxR - b.minR
      const gRange = b.maxG - b.minG
      const blRange = b.maxB - b.minB
      const maxRange = Math.max(rRange, gRange, blRange)
      if (maxRange <= 0) continue
      const score = maxRange * Math.pow(b.weight, 0.5)
      if (score > bestScore) {
        bestScore = score
        bestIdx = i
      }
    }
    if (bestIdx === -1) break
    const box = boxes[bestIdx]!
    const rRange = box.maxR - box.minR
    const gRange = box.maxG - box.minG
    const bRange = box.maxB - box.minB
    const ch = rRange >= gRange && rRange >= bRange ? 0 : gRange >= bRange ? 1 : 2
    box.items.sort((a, b) => (ch === 0 ? a.r - b.r : ch === 1 ? a.g - b.g : a.b - b.b))
    const halfWeight = box.weight / 2
    let acc = 0
    let splitAt = 0
    for (let i = 0; i < box.items.length - 1; i++) {
      acc += box.items[i]!.weight
      if (acc >= halfWeight) {
        splitAt = i + 1
        break
      }
    }
    if (splitAt <= 0 || splitAt >= box.items.length) {
      // Fallback to midpoint
      splitAt = box.items.length >>> 1
    }
    const leftItems = box.items.slice(0, splitAt)
    const rightItems = box.items.slice(splitAt)
    if (leftItems.length === 0 || rightItems.length === 0) {
      box.items = []
      continue
    }
    boxes.splice(bestIdx, 1, makeBox(leftItems), makeBox(rightItems))
  }

  return boxes
    .filter(b => b.items.length > 0)
    .map(box => {
      let r = 0, g = 0, b = 0
      for (const it of box.items) {
        r += it.sr
        g += it.sg
        b += it.sb
      }
      const w = box.weight || 1
      return [
        Math.max(0, Math.min(255, Math.round(r / w))),
        Math.max(0, Math.min(255, Math.round(g / w))),
        Math.max(0, Math.min(255, Math.round(b / w))),
      ] as RGB
    })
}

type KdNode = {
  point: RGB
  index: number
  axis: number
  left: KdNode | null
  right: KdNode | null
}

function buildKdTree(points: RGB[], indices: number[], depth = 0): KdNode | null {
  if (indices.length === 0) return null
  const axis = depth % 3
  indices.sort((a, b) => points[a]![axis] - points[b]![axis])
  const mid = indices.length >>> 1
  return {
    point: points[indices[mid]!]!,
    index: indices[mid]!,
    axis,
    left: buildKdTree(points, indices.slice(0, mid), depth + 1),
    right: buildKdTree(points, indices.slice(mid + 1), depth + 1),
  }
}

function nearestInKd(
  root: KdNode | null,
  r: number,
  g: number,
  b: number,
  best: { index: number; dist: number },
): void {
  if (!root) return
  const dr = r - root.point[0]
  const dg = g - root.point[1]
  const db = b - root.point[2]
  const d = dr * dr + dg * dg + db * db
  if (d < best.dist) {
    best.dist = d
    best.index = root.index
  }
  const diff = (root.axis === 0 ? dr : root.axis === 1 ? dg : db)
  const first = diff <= 0 ? root.left : root.right
  const second = diff <= 0 ? root.right : root.left
  nearestInKd(first, r, g, b, best)
  if (diff * diff < best.dist) {
    nearestInKd(second, r, g, b, best)
  }
}

/** Lazily cached 5-bit-per-channel nearest-color table (filled on demand). */
function createPaletteLookup(palette: RGB[]) {
  const lut = new Int16Array(32768).fill(-1)
  const root = buildKdTree(palette, palette.map((_, i) => i))
  const best = { index: 0, dist: Infinity }
  return (qIdx: number): number => {
    const cached = lut[qIdx]!
    if (cached !== -1) return cached
    best.index = 0
    best.dist = Infinity
    const r = (((qIdx >> 10) & 31) << 3) + 4
    const g = (((qIdx >> 5) & 31) << 3) + 4
    const b = ((qIdx & 31) << 3) + 4
    nearestInKd(root, r, g, b, best)
    lut[qIdx] = best.index
    return best.index
  }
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

export type QuantizedSixel = {
  width: number
  height: number
  palette: RGB[]
  indices: Int16Array
}

/** Encode a rectangular slice (by pixel offsets) of a quantized image as Sixel. */
export function encodeSixelIndexSlice(
  quant: QuantizedSixel,
  cropX: number,
  cropY: number,
  cropW: number,
  cropH: number,
): string {
  cropX = Math.max(0, Math.min(quant.width, Math.floor(cropX)))
  cropY = Math.max(0, Math.min(quant.height, Math.floor(cropY)))
  cropW = Math.max(0, Math.min(quant.width - cropX, Math.floor(cropW)))
  cropH = Math.max(0, Math.min(quant.height - cropY, Math.floor(cropH)))
  if (cropW <= 0 || cropH <= 0) return ''
  const palette = quant.palette
  const fullIndices = quant.indices
  const { width, height } = { width: cropW, height: cropH }

  const used = new Uint8Array(palette.length)
  for (let y = 0; y < height; y++) {
    const rowOff = (cropY + y) * quant.width + cropX
    for (let x = 0; x < width; x++) {
      const idx = fullIndices[rowOff + x]!
      if (idx >= 0) used[idx] = 1
    }
  }

  let out = `\x1bP0;1;0q"1;1;${width};${height}`
  const usedIndices: number[] = []
  for (let i = 0; i < palette.length; i++) {
    if (!used[i]) continue
    usedIndices.push(i)
    const [r, g, b] = palette[i]!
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
          const idx = fullIndices[(cropY + y) * quant.width + cropX + x]!
          if (idx === colorIndex) bits |= 1 << dy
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
  return out
}

function quantizeSixelPixels(
  rgbaPixels: Uint8Array,
  width: number,
  height: number,
): QuantizedSixel {
  const opaque: Array<[number, number, number]> = []
  const step = Math.max(1, Math.floor((width * height) / 65536))
  for (let i = 0; i < width * height; i += step) {
    const o = i * 4
    if (rgbaPixels[o + 3]! !== 0) {
      opaque.push([rgbaPixels[o]!, rgbaPixels[o + 1]!, rgbaPixels[o + 2]!])
    }
  }

  const palette = buildAdaptivePalette(opaque, MAX_SIXEL_COLORS)
  const pixelIndices = new Int16Array(width * height).fill(-1)
  if (palette.length === 0) return { width, height, palette, indices: pixelIndices }

  const lookupColor = createPaletteLookup(palette)
  const rowErrR = new Float32Array(width + 2)
  const rowErrG = new Float32Array(width + 2)
  const rowErrB = new Float32Array(width + 2)
  const nextErrR = new Float32Array(width + 2)
  const nextErrG = new Float32Array(width + 2)
  const nextErrB = new Float32Array(width + 2)

  for (let y = 0; y < height; y++) {
    nextErrR.fill(0)
    nextErrG.fill(0)
    nextErrB.fill(0)
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 4
      if (rgbaPixels[o + 3] === 0) {
        pixelIndices[y * width + x] = -1
        continue
      }
      const r = Math.max(0, Math.min(255, Math.round(rgbaPixels[o]! + rowErrR[x + 1]!)))
      const g = Math.max(0, Math.min(255, Math.round(rgbaPixels[o + 1]! + rowErrG[x + 1]!)))
      const b = Math.max(0, Math.min(255, Math.round(rgbaPixels[o + 2]! + rowErrB[x + 1]!)))
      const qIdx = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3)
      const idx = lookupColor(qIdx)
      const pal = palette[idx]!
      const er = r - pal[0]
      const eg = g - pal[1]
      const eb = b - pal[2]
      pixelIndices[y * width + x] = idx

      rowErrR[x + 2] += (er * 7) / 16
      nextErrR[x] += (er * 3) / 16
      nextErrR[x + 1] += (er * 5) / 16
      nextErrR[x + 2] += (er * 1) / 16

      rowErrG[x + 2] += (eg * 7) / 16
      nextErrG[x] += (eg * 3) / 16
      nextErrG[x + 1] += (eg * 5) / 16
      nextErrG[x + 2] += (eg * 1) / 16

      rowErrB[x + 2] += (eb * 7) / 16
      nextErrB[x] += (eb * 3) / 16
      nextErrB[x + 1] += (eb * 5) / 16
      nextErrB[x + 2] += (eb * 1) / 16
    }
    // Clamp diffused error to avoid ringing halos at sharp edges.
    for (let x = 0; x < width; x++) {
      rowErrR[x + 1] = Math.max(-48, Math.min(48, nextErrR[x + 1]!))
      rowErrG[x + 1] = Math.max(-48, Math.min(48, nextErrG[x + 1]!))
      rowErrB[x + 1] = Math.max(-48, Math.min(48, nextErrB[x + 1]!))
    }
  }
  return { width, height, palette, indices: pixelIndices }
}

export async function encodeSixel(
  input: TerminalImageInput,
  options: TerminalImageEncodeOptions = {},
): Promise<EncodedTerminalImage> {
  const { Jimp } = await import('jimp')
  const image = await Jimp.read(
    Buffer.isBuffer(input) ? input : Buffer.from(input),
  )
  const origW = image.bitmap.width
  const origH = image.bitmap.height
  const layout = computeTerminalImageLayout(origW, origH, options)
  const boxW = Math.max(1, layout.cols * layout.cellWidth)
  const boxH = Math.max(1, layout.rows * layout.cellHeight)
  const scale = Math.min(boxW / origW, boxH / origH)
  const targetW = Math.max(1, Math.round(origW * scale))
  const targetH = Math.max(1, Math.min(boxH, Math.round(origH * scale)))

  if (image.bitmap.width !== targetW || image.bitmap.height !== targetH) {
    image.resize({ w: targetW, h: targetH })
  }

  const alphaThreshold = options.alphaThreshold ?? 128
  const background = parseBackground(options.background)
  const raw = image.bitmap.data
  const rgba = new Uint8Array(targetW * targetH * 4)
  for (let p = 0; p < targetW * targetH; p++) {
    const o = p * 4
    const a = raw[o + 3] ?? 255
    if (a < alphaThreshold) {
      if (background) {
        rgba[o] = background[0]
        rgba[o + 1] = background[1]
        rgba[o + 2] = background[2]
        rgba[o + 3] = 255
      }
      continue
    }
    if (background && a < 255) {
      const alpha = a / 255
      rgba[o] = Math.round((raw[o] ?? 0) * alpha + background[0] * (1 - alpha))
      rgba[o + 1] = Math.round((raw[o + 1] ?? 0) * alpha + background[1] * (1 - alpha))
      rgba[o + 2] = Math.round((raw[o + 2] ?? 0) * alpha + background[2] * (1 - alpha))
    } else {
      rgba[o] = raw[o] ?? 0
      rgba[o + 1] = raw[o + 1] ?? 0
      rgba[o + 2] = raw[o + 2] ?? 0
    }
    rgba[o + 3] = 255
  }

  const quant = quantizeSixelPixels(rgba, targetW, targetH)
  const data = encodeSixelIndexSlice(quant, 0, 0, targetW, targetH)
  return {
    ...toEncoded('sixel', data, layout, layout.cols * layout.cellWidth, layout.rows * layout.cellHeight),
    sixelQuantized: quant,
  }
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

