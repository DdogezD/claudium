import type { QuantizedSixel } from './terminalImageEncoders.js'
import { readFile } from 'fs/promises'
import { da1 } from '../ink/terminal-querier.js'
import type { TerminalQuerier } from '../ink/terminal-querier.js'

/**
 * Terminal inline image support.
 *
 * One module owns capability detection, image layout, the small registry used
 * by Ink to replace reserved cells with a graphics escape, and the public
 * encoder dispatch API. Heavy image decoding / encoding lives in
 * `terminalImageEncoders.ts` and is loaded lazily so importing the renderer
 * never pulls in jimp.
 */

export type TerminalImageProtocol = 'sixel' | 'kitty' | 'iterm2'
export type TerminalImageMultiplexer = 'tmux' | 'screen' | null
export type TerminalImageSource = 'override' | 'env' | 'da1' | 'none'
export type TerminalImageEnv = Record<string, string | undefined>

export type TerminalImageSupport = {
  protocol: TerminalImageProtocol | null
  multiplexer: TerminalImageMultiplexer
  /** True when the protocol came from an explicit environment override. */
  forced: boolean
  source: TerminalImageSource
  reason: string
}

export const DEFAULT_TERMINAL_CELL_WIDTH = 10
export const DEFAULT_TERMINAL_CELL_HEIGHT = 20
export const DEFAULT_MAX_IMAGE_COLS = 40
export const DEFAULT_MAX_IMAGE_ROWS = 10

// Private-use sentinels stored in screen cells for an image rectangle.
//   anchor token:  \uE000<base36 id>\uE001  (top-left cell only)
//   cell marker:   \uE002                   (every other cell of the rect)
// terminal.ts swaps the anchor for the graphics escape and each marker for a
// cursor-forward so the terminal cursor model stays in sync without drawing
// over the image. When the image goes away, all marker cells turn into spaces
// in the diff and overwrite the rectangle on the terminal.
const ANCHOR_PREFIX = '\uE000'
const ANCHOR_SUFFIX = '\uE001'
export const TERMINAL_IMAGE_CELL_MARKER = '\uE002'

export type TerminalImageLayoutOptions = {
  /** Maximum width in terminal cells. `cols` is an explicit target size. */
  maxCols?: number
  /** Maximum height in terminal cells. `rows` is an explicit target size. */
  maxRows?: number
  cols?: number
  rows?: number
  cellWidth?: number
  cellHeight?: number
}

export type TerminalImageLayout = {
  cols: number
  rows: number
  /** Pixel size the encoders resize the image to. */
  pixelWidth: number
  pixelHeight: number
  /** Aspect-preserving scaled size before rounding up to whole cells. */
  scaledWidth: number
  scaledHeight: number
  cellWidth: number
  cellHeight: number
  imageWidth: number
  imageHeight: number
}

export type TerminalImageEncodeOptions = TerminalImageLayoutOptions & {
  /** Optional background for transparent pixels, e.g. '#000000' or [r,g,b]. */
  background?: string | [number, number, number]
  /** Pixels with alpha below this (0-255) are transparent in Sixel output. */
  alphaThreshold?: number
  /** When set, the complete escape sequence is wrapped for this multiplexer. */
  multiplexer?: TerminalImageMultiplexer
}

export type EncodedTerminalImage = {
  sixelQuantized?: QuantizedSixel
  protocol: TerminalImageProtocol
  /** Complete escape sequence ready to write to the terminal. */
  data: string
  /** Alias of `data` for callers that prefer the name `sequence`. */
  sequence: string
  cols: number
  rows: number
  pixelWidth: number
  pixelHeight: number
  width: number
  height: number
  cellWidth: number
  cellHeight: number
}

export type RegisteredTerminalImage = {
  token: string
  sequence: string
  cols: number
  rows: number
  protocol: TerminalImageProtocol
}

export type TerminalImagePayload = {
  sixelQuantized?: QuantizedSixel
  multiplexer?: TerminalImageMultiplexer | null
  sequence: string
  cols: number
  rows: number
  protocol: TerminalImageProtocol
}

// -- Detection ---------------------------------------------------------------

type ParsedOverride = TerminalImageProtocol | 'off' | 'auto' | null

function parseOverride(value: string | undefined): ParsedOverride {
  if (value === undefined) return null
  const v = value.trim().toLowerCase()
  if (!v) return null
  if (v === 'auto') return 'auto'
  if (v === 'off' || v === 'none' || v === 'disabled' || v === '0' || v === 'false') {
    return 'off'
  }
  if (v === 'sixel') return 'sixel'
  if (v === 'kitty') return 'kitty'
  if (v === 'iterm' || v === 'iterm2' || v === 'iterm-2') return 'iterm2'
  return null
}

function getMultiplexer(env: TerminalImageEnv): TerminalImageMultiplexer {
  if (env['TMUX']) return 'tmux'
  if (env['STY']) return 'screen'
  return null
}

/** DA1 result cached from an optional graphics probe. undefined = not probed. */
let da1SixelSupported: boolean | undefined
const supportListeners = new Set<() => void>()
let probedQueriers = new WeakSet<object>()

export function subscribeTerminalImageSupport(listener: () => void): () => void {
  supportListeners.add(listener)
  return () => {
    supportListeners.delete(listener)
  }
}

function notifySupportChange(): void {
  for (const listener of [...supportListeners]) listener()
}

/** Record DA1 primary attributes (the Sixel attribute is parameter 4). */
export function recordDa1SixelParams(
  params: readonly number[] | undefined,
): void {
  if (!params || !Array.isArray(params)) return
  recordDa1SixelSupport(params.includes(4))
}

export function recordDa1SixelSupport(supported: boolean): void {
  if (da1SixelSupported === supported) return
  da1SixelSupported = supported
  notifySupportChange()
}

/** Reset cached probe state. Exported for tests. */
export function resetTerminalImageSupport(): void {
  probedQueriers = new WeakSet<object>()
  if (da1SixelSupported !== undefined) {
    da1SixelSupported = undefined
    notifySupportChange()
  }
}

/**
 * Detect how (and whether) the terminal can display inline images.
 *
 * Order:
 *  1. `CLAUDIUM_TERMINAL_IMAGES` then `CLAUDE_CODE_FORCE_TERMINAL_IMAGES`:
 *     `sixel|kitty|iterm|off|auto` (unknown values fall back to auto).
 *  2. Auto: inside tmux/screen we conservatively return no graphics unless a
 *     protocol was explicitly forced; callers that force a protocol get the
 *     sequence wrapped in multiplexer passthrough.
 *  3. Environment heuristics: WT_SESSION -> sixel, KITTY_WINDOW_ID or
 *     TERM/TERM_PROGRAM kitty/ghostty -> kitty, TERM_PROGRAM iTerm.app -> iterm2.
 *  4. Cached DA1 attributes probe result, if one ran.
 */
export function detectTerminalImageSupport(
  env: TerminalImageEnv = process.env,
): TerminalImageSupport {
  const multiplexer = getMultiplexer(env)
  const override =
    parseOverride(env['CLAUDIUM_TERMINAL_IMAGES']) ??
    parseOverride(env['CLAUDE_CODE_FORCE_TERMINAL_IMAGES'])

  if (override === 'off') {
    return {
      protocol: null,
      multiplexer,
      forced: false,
      source: 'override',
      reason: 'override-off',
    }
  }
  if (override === 'sixel' || override === 'kitty' || override === 'iterm2') {
    return {
      protocol: override,
      multiplexer,
      forced: true,
      source: 'override',
      reason: 'override',
    }
  }

  if (multiplexer) {
    return {
      protocol: null,
      multiplexer,
      forced: false,
      source: 'none',
      reason: 'multiplexer-conservative',
    }
  }

  if (env['WT_SESSION']) {
    return {
      protocol: 'sixel',
      multiplexer: null,
      forced: false,
      source: 'env',
      reason: 'wt-session',
    }
  }

  const term = (env['TERM'] ?? '').toLowerCase()
  if (
    env['KITTY_WINDOW_ID'] ||
    env['TERM_PROGRAM'] === 'ghostty' ||
    term.includes('kitty') ||
    term.includes('ghostty')
  ) {
    return {
      protocol: 'kitty',
      multiplexer: null,
      forced: false,
      source: 'env',
      reason: term.includes('ghostty') || env['TERM_PROGRAM'] === 'ghostty'
        ? 'ghostty'
        : 'kitty',
    }
  }

  if (env['TERM_PROGRAM'] === 'iTerm.app') {
    return {
      protocol: 'iterm2',
      multiplexer: null,
      forced: false,
      source: 'env',
      reason: 'iterm2',
    }
  }

  if (da1SixelSupported === true) {
    return {
      protocol: 'sixel',
      multiplexer: null,
      forced: false,
      source: 'da1',
      reason: 'da1-sixel',
    }
  }

  return {
    protocol: null,
    multiplexer: null,
    forced: false,
    source: 'none',
    reason: 'env-none',
  }
}

export function getTerminalImageSupport(): TerminalImageSupport {
  return detectTerminalImageSupport(process.env)
}

export function detectTerminalImageProtocol(
  env: TerminalImageEnv = process.env,
): TerminalImageProtocol | null {
  return detectTerminalImageSupport(env).protocol
}

export function getTerminalImageProtocol(): TerminalImageProtocol | null {
  return getTerminalImageSupport().protocol
}

export function supportsTerminalImages(
  env: TerminalImageEnv = process.env,
): boolean {
  return detectTerminalImageProtocol(env) !== null
}

/**
 * Optional DA1 attributes probe. Resolves with a detected protocol (only
 * Sixel can be learned from DA1 attr 4 here) or null.
 *
 * We deliberately do NOT call querier.flush() afterwards: App.tsx already has
 * a DA1 sentinel in flight during startup, and an explicit `send(da1())`
 * resolves from the first DA1 reply while the startup sentinel consumes the
 * second one (TerminalQuerier matches explicit queries before sentinels).
 */
export async function probeTerminalImageSupport(
  querier: TerminalQuerier | null | undefined,
): Promise<TerminalImageProtocol | null> {
  const current = detectTerminalImageSupport(process.env)
  if (current.protocol !== null) return current.protocol
  if (current.reason === 'override-off' || current.reason === 'multiplexer-conservative') {
    return null
  }
  if (da1SixelSupported !== undefined) {
    return da1SixelSupported ? 'sixel' : null
  }
  if (!querier) return null
  if (probedQueriers.has(querier as unknown as object)) return null
  probedQueriers.add(querier as unknown as object)
  const response = await querier.send(da1())
  const supported =
    response?.type === 'da1' &&
    Array.isArray((response as { params?: number[] }).params) &&
    ((response as { params: number[] }).params.includes(4))
  recordDa1SixelSupport(supported)
  return supported ? 'sixel' : null
}

// -- Multiplexer wrapping ----------------------------------------------------

/**
 * Wrap a graphics escape for tmux/screen passthrough. Inside tmux every ESC
 * in the payload is doubled and the sequence is tunnelled in a DCS; screen
 * uses the simpler `ESC P ... ST` passthrough form.
 */
export function wrapTerminalImageSequence(
  sequence: string,
  multiplexer: TerminalImageMultiplexer,
): string {
  if (!multiplexer) return sequence
  if (multiplexer === 'tmux') {
    const escaped = sequence.replaceAll('\x1b', '\x1b\x1b')
    return `\x1bPtmux;${escaped}\x1b\\`
  }
  return `\x1bP${sequence}\x1b\\`
}

// -- Layout -----------------------------------------------------------------

/**
 * Fit an image (given in pixels) into a terminal cell rectangle. The image is
 * never upscaled past its natural size. `cols`/`rows` in the options are
 * explicit cell targets; `maxCols`/`maxRows` are bounds.
 */
export function computeTerminalImageLayout(
  imageWidth: number,
  imageHeight: number,
  options: TerminalImageLayoutOptions = {},
): TerminalImageLayout {
  const cellWidth = Math.max(
    1,
    Math.floor(options.cellWidth ?? DEFAULT_TERMINAL_CELL_WIDTH),
  )
  const cellHeight = Math.max(
    1,
    Math.floor(options.cellHeight ?? DEFAULT_TERMINAL_CELL_HEIGHT),
  )
  const explicitCols =
    options.cols !== undefined ? Math.max(1, Math.floor(options.cols)) : undefined
  const explicitRows =
    options.rows !== undefined ? Math.max(1, Math.floor(options.rows)) : undefined
  const maxCols = explicitCols ?? Math.max(1, Math.floor(options.maxCols ?? DEFAULT_MAX_IMAGE_COLS))
  const maxRows = explicitRows ?? Math.max(1, Math.floor(options.maxRows ?? DEFAULT_MAX_IMAGE_ROWS))

  const iw = Math.max(1, Math.floor(imageWidth))
  const ih = Math.max(1, Math.floor(imageHeight))

  const maxPixelWidth = maxCols * cellWidth
  const maxPixelHeight = maxRows * cellHeight
  const scale = Math.min(1, maxPixelWidth / iw, maxPixelHeight / ih)
  const scaledWidth = Math.max(1, Math.round(iw * scale))
  const scaledHeight = Math.max(1, Math.round(ih * scale))

  let cols: number
  let rows: number
  if (explicitCols !== undefined || explicitRows !== undefined) {
    cols = explicitCols ?? Math.max(1, Math.min(maxCols, Math.ceil(scaledWidth / cellWidth)))
    rows = explicitRows ?? Math.max(1, Math.min(maxRows, Math.ceil(scaledHeight / cellHeight)))
  } else {
    cols = Math.max(1, Math.min(maxCols, Math.ceil(scaledWidth / cellWidth)))
    rows = Math.max(1, Math.min(maxRows, Math.ceil(scaledHeight / cellHeight)))
  }

  // Sixel and the cell-area encoders fill the whole reserved cell rectangle.
  const pixelWidth = cols * cellWidth
  const pixelHeight = rows * cellHeight

  return {
    cols,
    rows,
    pixelWidth,
    pixelHeight,
    scaledWidth,
    scaledHeight,
    cellWidth,
    cellHeight,
    imageWidth: iw,
    imageHeight: ih,
  }
}

// -- Public encoding API (lazy-loads encoders) ------------------------------

export type TerminalImageInput = Buffer | Uint8Array

export async function encodeTerminalImage(
  input: TerminalImageInput,
  protocol: TerminalImageProtocol,
  options: TerminalImageEncodeOptions = {},
): Promise<EncodedTerminalImage> {
  const encoders = await import('./terminalImageEncoders.js')
  let encoded: EncodedTerminalImage
  switch (protocol) {
    case 'sixel':
      encoded = await encoders.encodeSixel(input, options)
      break
    case 'kitty':
      encoded = await encoders.encodeKitty(input, options)
      break
    case 'iterm2':
      encoded = await encoders.encodeITerm2(input, options)
      break
  }
  if (options.multiplexer) {
    const data = wrapTerminalImageSequence(encoded.data, options.multiplexer)
    encoded = { ...encoded, data, sequence: data }
  }
  return encoded
}

export const encodeImage = encodeTerminalImage

export async function encodeTerminalImageFile(
  filePath: string,
  protocol: TerminalImageProtocol,
  options: TerminalImageEncodeOptions = {},
): Promise<EncodedTerminalImage> {
  const buffer = await readFile(filePath)
  return encodeTerminalImage(buffer, protocol, options)
}

export async function encodeSixel(
  input: TerminalImageInput,
  options: TerminalImageEncodeOptions = {},
): Promise<EncodedTerminalImage> {
  const encoders = await import('./terminalImageEncoders.js')
  return encoders.encodeSixel(input, options)
}

export async function encodeKitty(
  input: TerminalImageInput,
  options: TerminalImageEncodeOptions = {},
): Promise<EncodedTerminalImage> {
  const encoders = await import('./terminalImageEncoders.js')
  return encoders.encodeKitty(input, options)
}

export async function encodeITerm2(
  input: TerminalImageInput,
  options: TerminalImageEncodeOptions = {},
): Promise<EncodedTerminalImage> {
  const encoders = await import('./terminalImageEncoders.js')
  return encoders.encodeITerm2(input, options)
}

export const encodeIterm = encodeITerm2

// -- Ink sentinel registry ---------------------------------------------------

let nextImageTokenId = 1
const imageRegistry = new Map<string, TerminalImagePayload>()
const MAX_REGISTRY_ENTRIES = 128

function getPayloadByToken(token: string): TerminalImagePayload | undefined {
  if (
    token.length < ANCHOR_PREFIX.length + ANCHOR_SUFFIX.length ||
    !token.startsWith(ANCHOR_PREFIX) ||
    !token.endsWith(ANCHOR_SUFFIX)
  ) {
    return undefined
  }
  const id = token.slice(ANCHOR_PREFIX.length, -ANCHOR_SUFFIX.length)
  return imageRegistry.get(id)
}

/** Register an encoded image and return the anchor cell token for it. */
export function registerTerminalImage(
  encoded: EncodedTerminalImage,
): RegisteredTerminalImage {
  const id = (nextImageTokenId++).toString(36)
  const token = `${ANCHOR_PREFIX}${id}${ANCHOR_SUFFIX}`
  const payload: TerminalImagePayload = {
    sixelQuantized: encoded.sixelQuantized,
    sequence: encoded.data,
    cols: encoded.cols,
    rows: encoded.rows,
    protocol: encoded.protocol,
  }
  imageRegistry.set(id, payload)
  if (imageRegistry.size > MAX_REGISTRY_ENTRIES) {
    const oldest = imageRegistry.keys().next().value
    if (oldest !== undefined) imageRegistry.delete(oldest)
  }
  return {
    token,
    sequence: payload.sequence,
    cols: payload.cols,
    rows: payload.rows,
    protocol: payload.protocol,
  }
}

export function getTerminalImagePayload(
  token: string,
): TerminalImagePayload | undefined {
  return getPayloadByToken(token)
}

/**
 * Draw an image anchored at the current cursor cell and leave the cursor one
 * cell to the right (matching the anchor cell's width in the screen model).
 * Save/restore guards against terminals that move the cursor after graphics.
 */
export function renderTerminalImageSequence(sequence: string): string {
  return `\x1b7${sequence}\x1b8\x1b[C`
}

const CURSOR_FORWARD_ONE = '\x1b[C'

/**
 * Replace anchor tokens and cell markers in a stdout patch produced by the
 * log-update diff. Marker cells only advance the cursor; they never draw text
 * over the image. Non-image content passes through untouched.
 */
export function substituteTerminalImageTokens(content: string): string {
  if (!content.includes(ANCHOR_PREFIX) && !content.includes(TERMINAL_IMAGE_CELL_MARKER)) {
    return content
  }
  let result = ''
  let i = 0
  while (i < content.length) {
    const ch = content[i]
    if (ch === ANCHOR_PREFIX) {
      const end = content.indexOf(ANCHOR_SUFFIX, i + 1)
      if (end !== -1) {
        const token = content.slice(i, end + 1)
        const payload = getPayloadByToken(token)
        if (payload) {
          result += renderTerminalImageSequence(payload.sequence)
          i = end + 1
          continue
        }
      }
    }
    if (ch === TERMINAL_IMAGE_CELL_MARKER) {
      result += CURSOR_FORWARD_ONE
      i += 1
      continue
    }
    result += ch
    i += 1
  }
  return result
}

export function isTerminalImageAnchor(char: string): boolean {
  return getPayloadByToken(char) !== undefined
}

/** Replace anchor tokens and cell markers with plain spaces (non-TTY). */
export function stripTerminalImageTokens(content: string): string {
  if (!content.includes(ANCHOR_PREFIX) && !content.includes(TERMINAL_IMAGE_CELL_MARKER)) {
    return content
  }
  let result = ''
  let i = 0
  while (i < content.length) {
    const ch = content[i]
    if (ch === ANCHOR_PREFIX) {
      const end = content.indexOf(ANCHOR_SUFFIX, i + 1)
      if (end !== -1) {
        const token = content.slice(i, end + 1)
        if (getPayloadByToken(token)) {
          result += ' '
          i = end + 1
          continue
        }
      }
    }
    if (ch === TERMINAL_IMAGE_CELL_MARKER) {
      result += ' '
      i += 1
      continue
    }
    result += ch
    i += 1
  }
  return result
}


function sixelSliceRleLine(chars: string): string {
  let out = ''
  let runChar = ''
  let runLength = 0
  const flush = () => {
    if (runLength === 0) return
    out += runLength >= 3 ? `!${runLength}${runChar}` : runChar.repeat(runLength)
  }
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i]!
    if (ch === runChar) runLength++
    else {
      flush()
      runChar = ch
      runLength = 1
    }
  }
  flush()
  return out
}

function encodeSixelQuantSlice(
  q: QuantizedSixel,
  top: number,
  bottom: number,
  width: number,
): string {
  const height = bottom - top
  const palette = q.palette
  const fullIndices = q.indices
  const used = new Uint8Array(palette.length)
  for (let y = top; y < bottom; y++) {
    const rowOff = y * q.width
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
    out += `#${i};2;${Math.round((r * 100) / 255)};${Math.round((g * 100) / 255)};${Math.round((b * 100) / 255)}`
  }

  const bandCount = Math.ceil(height / 6)
  for (let band = 0; band < bandCount; band++) {
    const y0 = band * 6
    const planes: string[] = []
    for (const colorIndex of usedIndices) {
      const chars: string[] = []
      let hasPixel = false
      for (let x = 0; x < width; x++) {
        let bits = 0
        for (let dy = 0; dy < 6; dy++) {
          const y = y0 + dy
          if (y >= height) break
          if (fullIndices[(top + y) * q.width + x] === colorIndex) bits |= 1 << dy
        }
        if (bits !== 0) hasPixel = true
        chars.push(String.fromCharCode(63 + bits))
      }
      if (hasPixel) planes.push(`#${colorIndex}${sixelSliceRleLine(chars.join(''))}`)
    }
    if (planes.length > 0) out += planes.join('$')
    if (band < bandCount - 1) out += '-'
  }
  return out + '\x1b\\'
}

const sliceSequenceCache = new Map<string, string>()

/**
 * Return a terminal escape drawing only the visible vertical slice of an image
 * (from cropTopPixels to cropBottomPixels, measured from the image's top in
 * pixels). Falls back to the full pre-encoded sequence for uncropped or
 * non-Sixel images.
 */
export function getTerminalImageSliceSequence(
  token: string,
  cropTopPixels: number,
  cropBottomPixels: number,
  cellHeight: number,
): string | null {
  const payload = getPayloadByToken(token)
  if (!payload) return null
  const q = payload.sixelQuantized
  if (!q) return payload.sequence
  void cellHeight
  // Only draw a slice if we have quantized Sixel pixels and the cropped slice
  // is non-trivial; otherwise draw full sequence (guard bounds).
  const fullHeight = q.height
  const top = Math.max(0, Math.min(fullHeight - 1, Math.round(cropTopPixels)))
  const bottom = Math.max(top + 1, Math.min(fullHeight, Math.round(cropBottomPixels)))
  if (top <= 0 && bottom >= fullHeight) return payload.sequence

  const cacheKey = `${token}:${top}:${bottom}`
  const cached = sliceSequenceCache.get(cacheKey)
  if (cached !== undefined) return cached
  const rawSeq = encodeSixelQuantSlice(q, top, bottom, q.width)
  sliceSequenceCache.set(cacheKey, rawSeq)
  if (sliceSequenceCache.size > 64) {
    const oldest = sliceSequenceCache.keys().next().value
    if (oldest !== undefined) sliceSequenceCache.delete(oldest)
  }
  return rawSeq
}

/** Clear the registry. Exported for tests. */
export function clearTerminalImageRegistry(): void {
  imageRegistry.clear()
  nextImageTokenId = 1
}
