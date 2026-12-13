import type {
  Base64ImageSource,
  ImageBlockParam,
} from '@anthropic-ai/sdk/resources/messages.mjs'
import {
  API_IMAGE_MAX_BASE64_SIZE,
  IMAGE_MAX_HEIGHT,
  IMAGE_MAX_WIDTH,
  IMAGE_TARGET_RAW_SIZE,
} from '../constants/apiLimits.js'
import { logForDebugging } from './debug.js'
import { formatFileSize } from './format.js'
import { logError } from './log.js'

type ImageMediaType = 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp'

/**
 * Error thrown when image resizing fails and the image exceeds the API limit.
 */
export class ImageResizeError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ImageResizeError'
  }
}

export type ImageDimensions = {
  originalWidth?: number
  originalHeight?: number
  displayWidth?: number
  displayHeight?: number
}

export interface ResizeResult {
  buffer: Buffer
  mediaType: string
  dimensions?: ImageDimensions
}

export interface ImageBlockWithDimensions {
  block: ImageBlockParam
  dimensions?: ImageDimensions
}

interface CompressedImageResult {
  base64: string
  mediaType: Base64ImageSource['media_type']
  originalSize: number
}

/** Media type jimp can decode and re-encode. WebP has no decoder here. */
type JimpOutputMime = 'image/png' | 'image/jpeg' | 'image/gif'

function jimpOutputMimeType(imageBuffer: Buffer): JimpOutputMime | null {
  switch (detectImageFormatFromBuffer(imageBuffer)) {
    case 'image/jpeg':
      return 'image/jpeg'
    case 'image/gif':
      return 'image/gif'
    case 'image/webp':
      return null
    default:
      return 'image/png'
  }
}

/** True when the API doesn't accept the container and it must be re-encoded. */
function needsFormatConversion(buffer: Buffer): boolean {
  return (
    (buffer[0] === 0x42 && buffer[1] === 0x4d) || // BMP
    (buffer[0] === 0x49 && buffer[1] === 0x49 && buffer[2] === 0x2a) || // TIFF LE
    (buffer[0] === 0x4d && buffer[1] === 0x4d && buffer[2] === 0x00) || // TIFF BE
    (buffer[0] === 0x00 && buffer[1] === 0x00 && buffer[2] === 0x01 && buffer[3] === 0x00) // ICO
  )
}

/**
 * Reads pixel dimensions from the container header without decoding pixels.
 * Returns null for containers whose dimensions can't be read cheaply.
 */
function readImageDimensions(
  buffer: Buffer,
): { width: number; height: number } | null {
  // PNG: IHDR width/height at bytes 16-23.
  if (
    buffer.length >= 24 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47
  ) {
    return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) }
  }

  // GIF: logical screen width/height at bytes 6-9 (little-endian).
  if (
    buffer.length >= 10 &&
    buffer[0] === 0x47 &&
    buffer[1] === 0x49 &&
    buffer[2] === 0x46
  ) {
    return { width: buffer.readUInt16LE(6), height: buffer.readUInt16LE(8) }
  }

  // BMP: width/height in BITMAPINFOHEADER (signed, height may be negative).
  if (buffer.length >= 26 && buffer[0] === 0x42 && buffer[1] === 0x4d) {
    return {
      width: Math.abs(buffer.readInt32LE(18)),
      height: Math.abs(buffer.readInt32LE(22)),
    }
  }

  // WebP: RIFF wrapper, then a VP8X, VP8L or VP8 chunk carries the size.
  if (
    buffer.length >= 30 &&
    buffer.toString('ascii', 0, 4) === 'RIFF' &&
    buffer.toString('ascii', 8, 12) === 'WEBP'
  ) {
    const chunk = buffer.toString('ascii', 12, 16)
    if (chunk === 'VP8X') {
      return {
        width: 1 + buffer.readUIntLE(24, 3),
        height: 1 + buffer.readUIntLE(27, 3),
      }
    }
    if (chunk === 'VP8L' && buffer[20] === 0x2f) {
      const bits = buffer.readUInt32LE(21)
      return { width: 1 + (bits & 0x3fff), height: 1 + ((bits >> 14) & 0x3fff) }
    }
    if (
      chunk === 'VP8 ' &&
      buffer[23] === 0x9d &&
      buffer[24] === 0x01 &&
      buffer[25] === 0x2a
    ) {
      return {
        width: buffer.readUInt16LE(26) & 0x3fff,
        height: buffer.readUInt16LE(28) & 0x3fff,
      }
    }
    return null
  }

  // JPEG: scan segments for a Start-Of-Frame marker.
  if (buffer.length >= 4 && buffer[0] === 0xff && buffer[1] === 0xd8) {
    let offset = 2
    while (offset + 9 <= buffer.length) {
      if (buffer[offset] !== 0xff) {
        offset += 1
        continue
      }
      let marker = buffer[offset + 1]!
      while (marker === 0xff && offset + 2 < buffer.length) {
        offset += 1
        marker = buffer[offset + 1]!
      }
      offset += 2
      // Standalone markers carry no length field.
      if (
        marker === 0xd8 ||
        marker === 0x01 ||
        (marker >= 0xd0 && marker <= 0xd7)
      ) {
        continue
      }
      // End of image / start of scan before any SOF: dimensions unavailable.
      if (marker === 0xd9 || marker === 0xda || offset + 2 > buffer.length) {
        break
      }
      const segmentLength = buffer.readUInt16BE(offset)
      if (segmentLength < 2) break
      const isStartOfFrame =
        marker >= 0xc0 &&
        marker <= 0xcf &&
        marker !== 0xc4 &&
        marker !== 0xc8 &&
        marker !== 0xcc
      if (isStartOfFrame) {
        if (offset + 7 > buffer.length) break
        return {
          height: buffer.readUInt16BE(offset + 3),
          width: buffer.readUInt16BE(offset + 5),
        }
      }
      offset += segmentLength
    }
    return null
  }

  return null
}

/**
 * Converts formats the API rejects (BMP/TIFF/ICO) to PNG. This lets compiled
 * builds attach screenshots captured as BMP (the Windows/WSL clipboard
 * default). Returns the input unchanged when no conversion is needed or the
 * buffer can't be decoded.
 */
export async function convertImageToSupportedFormat(
  imageBuffer: Buffer,
): Promise<Buffer> {
  if (!needsFormatConversion(imageBuffer)) return imageBuffer

  try {
    const { Jimp } = await import('jimp')
    const image = await Jimp.read(imageBuffer)
    return await image.getBuffer('image/png')
  } catch (error) {
    logError(error as Error)
    return imageBuffer
  }
}

/**
 * Decodes the image with jimp, downsamples so both edges fit the API dimension
 * cap, then re-encodes within the byte budget: PNG keeps transparency via a
 * palette reduction, otherwise it falls back to progressively lower-quality
 * JPEG and finally a smaller longest edge. Returns null for formats jimp can't
 * decode (WebP).
 */
async function resizeImageWithJimp(
  imageBuffer: Buffer,
): Promise<ResizeResult | null> {
  const outMime = jimpOutputMimeType(imageBuffer)
  if (!outMime) return null

  try {
    const { Jimp } = await import('jimp')
    const image = await Jimp.read(imageBuffer)
    const originalWidth = image.bitmap.width
    const originalHeight = image.bitmap.height

    if (originalWidth > IMAGE_MAX_WIDTH || originalHeight > IMAGE_MAX_HEIGHT) {
      image.scaleToFit({ w: IMAGE_MAX_WIDTH, h: IMAGE_MAX_HEIGHT })
    }
    const dimensions: ImageDimensions = {
      originalWidth,
      originalHeight,
      displayWidth: image.bitmap.width,
      displayHeight: image.bitmap.height,
    }

    let mediaType: string =
      outMime === 'image/jpeg' ? 'jpeg' : outMime.slice('image/'.length)
    let buffer = await image.getBuffer(outMime)

    // PNG can stay lossless-and-transparent by reducing its palette first.
    if (buffer.length > IMAGE_TARGET_RAW_SIZE && mediaType === 'png') {
      image.quantize({ colors: 256 })
      buffer = await image.getBuffer('image/png')
    }

    if (buffer.length > IMAGE_TARGET_RAW_SIZE) {
      // Lossless output still blows the byte budget: fall back to JPEG and
      // lower quality, then to a smaller longest edge.
      mediaType = 'jpeg'
      for (const quality of [80, 60, 40, 20]) {
        buffer = await image.getBuffer('image/jpeg', { quality })
        if (buffer.length <= IMAGE_TARGET_RAW_SIZE) break
      }
      if (buffer.length > IMAGE_TARGET_RAW_SIZE) {
        const longest = Math.max(image.bitmap.width, image.bitmap.height)
        if (longest > 1000) {
          image.scale(1000 / longest)
        }
        buffer = await image.getBuffer('image/jpeg', { quality: 20 })
        dimensions.displayWidth = image.bitmap.width
        dimensions.displayHeight = image.bitmap.height
      }
    }

    logForDebugging(
      `jimp resize ${originalWidth}x${originalHeight} -> ${dimensions.displayWidth}x${dimensions.displayHeight} (${mediaType}), ${buffer.length} bytes`,
    )
    return { buffer, mediaType, dimensions }
  } catch (error) {
    logError(error as Error)
    return null
  }
}

/**
 * Resize path backed by jimp. Images that already satisfy the API limits are
 * passed through untouched; anything else is decoded and downsampled.
 */
async function resizeImageToApiLimits(
  imageBuffer: Buffer,
  originalSize: number,
): Promise<ResizeResult> {
  const detectedExt = detectImageFormatFromBuffer(imageBuffer).slice(
    'image/'.length,
  )
  const dimensions = readImageDimensions(imageBuffer)
  const overDim =
    dimensions !== null &&
    (dimensions.width > IMAGE_MAX_WIDTH || dimensions.height > IMAGE_MAX_HEIGHT)
  const base64Size = Math.ceil((originalSize * 4) / 3)

  const passthrough = (): ResizeResult => ({
    buffer: imageBuffer,
    mediaType: detectedExt,
    dimensions: dimensions
      ? {
          originalWidth: dimensions.width,
          originalHeight: dimensions.height,
          displayWidth: dimensions.width,
          displayHeight: dimensions.height,
        }
      : undefined,
  })

  if (
    !needsFormatConversion(imageBuffer) &&
    base64Size <= API_IMAGE_MAX_BASE64_SIZE &&
    !overDim
  ) {
    return passthrough()
  }

  const result = await resizeImageWithJimp(imageBuffer)
  if (result) return result

  // jimp cannot decode this format (WebP). The API downsamples oversized
  // dimensions server-side without erroring, so passing through is safe as
  // long as the base64 budget holds; only a true byte overrun must fail.
  if (base64Size <= API_IMAGE_MAX_BASE64_SIZE) {
    return passthrough()
  }

  throw new ImageResizeError(
    `Unable to resize image (${formatFileSize(originalSize)} raw, ${formatFileSize(base64Size)} base64). ` +
      `The ${detectedExt} image exceeds the 5MB API limit and cannot be processed by this build's ` +
      `pure-JS image pipeline. Please resize or convert the image manually before attaching it.`,
  )
}

/**
 * Pure-JS compression. Progressively scales the image down and drops JPEG
 * quality until the encoded buffer fits `maxBytes`. Returns null when jimp
 * cannot decode the input (WebP).
 */
async function compressImageWithJimp(
  imageBuffer: Buffer,
  maxBytes: number,
): Promise<CompressedImageResult | null> {
  const outMime = jimpOutputMimeType(imageBuffer)
  if (!outMime) return null

  const originalSize = imageBuffer.length
  const detected = detectImageFormatFromBuffer(imageBuffer)
  const toResult = (
    buffer: Buffer,
    mediaType: Base64ImageSource['media_type'],
  ): CompressedImageResult => ({
    base64: buffer.toString('base64'),
    mediaType,
    originalSize,
  })

  if (originalSize <= maxBytes) {
    return toResult(imageBuffer, detected)
  }

  try {
    const { Jimp } = await import('jimp')
    const original = await Jimp.read(imageBuffer)

    for (const factor of [1.0, 0.75, 0.5, 0.25]) {
      const image = factor === 1 ? original : original.clone().scale(factor)

      let buffer = await image.getBuffer(outMime)
      if (buffer.length <= maxBytes) return toResult(buffer, outMime)

      // Palette reduction can rescue PNGs before paying lossy JPEG artefacts.
      if (outMime === 'image/png') {
        image.quantize({ colors: 256 })
        buffer = await image.getBuffer('image/png')
        if (buffer.length <= maxBytes) return toResult(buffer, 'image/png')
      }

      for (const quality of [80, 60, 40, 20]) {
        buffer = await image.getBuffer('image/jpeg', { quality })
        if (buffer.length <= maxBytes) return toResult(buffer, 'image/jpeg')
      }
    }

    return null
  } catch (error) {
    logError(error as Error)
    return null
  }
}

/**
 * Extracted from FileReadTool's readImage function
 * Resizes image buffer to meet size and dimension constraints
 */
export async function maybeResizeAndDownsampleImageBuffer(
  imageBuffer: Buffer,
  originalSize: number,
): Promise<ResizeResult> {
  if (imageBuffer.length === 0) {
    // Empty buffer would otherwise pass the size check `0 ≤ 5MB`, yielding an
    // empty base64 string that the API rejects with `image cannot be empty`.
    throw new ImageResizeError('Image file is empty (0 bytes)')
  }
  return resizeImageToApiLimits(imageBuffer, originalSize)
}

/**
 * Resizes an image content block if needed
 * Takes an image ImageBlockParam and returns a resized version if necessary
 * Also returns dimension information for coordinate mapping
 */
export async function maybeResizeAndDownsampleImageBlock(
  imageBlock: ImageBlockParam,
): Promise<ImageBlockWithDimensions> {
  // Only process base64 images
  if (imageBlock.source.type !== 'base64') {
    return { block: imageBlock }
  }

  // Decode base64 to buffer
  const imageBuffer = Buffer.from(imageBlock.source.data, 'base64')
  const originalSize = imageBuffer.length

  // Resize if needed
  const resized = await maybeResizeAndDownsampleImageBuffer(
    imageBuffer,
    originalSize,
  )

  // Return resized image block with dimension info
  return {
    block: {
      type: 'image',
      source: {
        type: 'base64',
        media_type:
          `image/${resized.mediaType}` as Base64ImageSource['media_type'],
        data: resized.buffer.toString('base64'),
      },
    },
    dimensions: resized.dimensions,
  }
}

/**
 * Compresses an image buffer to fit within a maximum byte size.
 *
 * Uses a multi-strategy fallback approach because simple compression often
 * fails for large screenshots, high-resolution photos, or images with complex
 * gradients. Each strategy is progressively more aggressive: preserve the
 * original format while scaling down, reduce the PNG palette, then convert to
 * aggressively compressed JPEG. Returns the input untouched when it already
 * fits, and throws when the buffer cannot be decoded or shrunk.
 */
export async function compressImageBuffer(
  imageBuffer: Buffer,
  maxBytes: number = IMAGE_TARGET_RAW_SIZE,
  _originalMediaType?: string,
): Promise<CompressedImageResult> {
  const jimpResult = await compressImageWithJimp(imageBuffer, maxBytes)
  if (jimpResult) return jimpResult

  // Compression could not decode or shrink the image; pass it through only if
  // it is already within the requested limit.
  if (imageBuffer.length <= maxBytes) {
    return {
      base64: imageBuffer.toString('base64'),
      mediaType: detectImageFormatFromBuffer(imageBuffer),
      originalSize: imageBuffer.length,
    }
  }

  throw new ImageResizeError(
    `Unable to compress image (${formatFileSize(imageBuffer.length)}) to fit within ${formatFileSize(maxBytes)}. ` +
      `Please use a smaller image.`,
  )
}

/**
 * Last-resort thumbnail: downscale so the longest edge is `maxEdge` and encode
 * as low-quality JPEG. Returns null when the image cannot be decoded (WebP).
 */
export async function createThumbnailBuffer(
  imageBuffer: Buffer,
  maxEdge: number,
  quality: number = 20,
): Promise<Buffer | null> {
  try {
    const { Jimp } = await import('jimp')
    const image = await Jimp.read(imageBuffer)
    image.scaleToFit({ w: maxEdge, h: maxEdge })
    return await image.getBuffer('image/jpeg', { quality })
  } catch (error) {
    logError(error as Error)
    return null
  }
}

/**
 * Compresses an image buffer to fit within a token limit.
 * Converts tokens to bytes using the formula: maxBytes = (maxTokens / 0.125) * 0.75
 */
export async function compressImageBufferWithTokenLimit(
  imageBuffer: Buffer,
  maxTokens: number,
  originalMediaType?: string,
): Promise<CompressedImageResult> {
  // Convert token limit to byte limit
  // base64 uses about 4/3 the original size, so we reverse this
  const maxBase64Chars = Math.floor(maxTokens / 0.125)
  const maxBytes = Math.floor(maxBase64Chars * 0.75)

  return compressImageBuffer(imageBuffer, maxBytes, originalMediaType)
}

/**
 * Compresses an image block to fit within a maximum byte size.
 * Wrapper around compressImageBuffer for ImageBlockParam.
 */
export async function compressImageBlock(
  imageBlock: ImageBlockParam,
  maxBytes: number = IMAGE_TARGET_RAW_SIZE,
): Promise<ImageBlockParam> {
  // Only process base64 images
  if (imageBlock.source.type !== 'base64') {
    return imageBlock
  }

  // Decode base64 to buffer
  const imageBuffer = Buffer.from(imageBlock.source.data, 'base64')

  // Check if already within size limit
  if (imageBuffer.length <= maxBytes) {
    return imageBlock
  }

  // Compress the image
  const compressed = await compressImageBuffer(imageBuffer, maxBytes)

  return {
    type: 'image',
    source: {
      type: 'base64',
      media_type: compressed.mediaType,
      data: compressed.base64,
    },
  }
}

/**
 * Detect image format from a buffer using magic bytes
 * @param buffer Buffer containing image data
 * @returns Media type string (e.g., 'image/png', 'image/jpeg') or 'image/png' as default
 */
export function detectImageFormatFromBuffer(buffer: Buffer): ImageMediaType {
  if (buffer.length < 4) return 'image/png' // default

  // Check PNG signature
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47
  ) {
    return 'image/png'
  }

  // Check JPEG signature (FFD8FF)
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'image/jpeg'
  }

  // Check GIF signature (GIF87a or GIF89a)
  if (buffer[0] === 0x47 && buffer[1] === 0x49 && buffer[2] === 0x46) {
    return 'image/gif'
  }

  // Check WebP signature (RIFF....WEBP)
  if (
    buffer[0] === 0x52 &&
    buffer[1] === 0x49 &&
    buffer[2] === 0x46 &&
    buffer[3] === 0x46
  ) {
    if (
      buffer.length >= 12 &&
      buffer[8] === 0x57 &&
      buffer[9] === 0x45 &&
      buffer[10] === 0x42 &&
      buffer[11] === 0x50
    ) {
      return 'image/webp'
    }
  }

  // Default to PNG if unknown
  return 'image/png'
}

/**
 * Detect image format from base64 data using magic bytes
 * @param base64Data Base64 encoded image data
 * @returns Media type string (e.g., 'image/png', 'image/jpeg') or 'image/png' as default
 */
export function detectImageFormatFromBase64(
  base64Data: string,
): ImageMediaType {
  try {
    const buffer = Buffer.from(base64Data, 'base64')
    return detectImageFormatFromBuffer(buffer)
  } catch {
    // Default to PNG on any error
    return 'image/png'
  }
}

/**
 * Creates a text description of image metadata including dimensions and source path.
 * Returns null if no useful metadata is available.
 */
export function createImageMetadataText(
  dims: ImageDimensions,
  sourcePath?: string,
): string | null {
  const { originalWidth, originalHeight, displayWidth, displayHeight } = dims
  // Skip if dimensions are not available or invalid
  // Note: checks for undefined/null and zero to prevent division by zero
  if (
    !originalWidth ||
    !originalHeight ||
    !displayWidth ||
    !displayHeight ||
    displayWidth <= 0 ||
    displayHeight <= 0
  ) {
    // If we have a source path but no valid dimensions, still return source info
    if (sourcePath) {
      return `[Image source: ${sourcePath}]`
    }
    return null
  }
  // Check if image was resized
  const wasResized =
    originalWidth !== displayWidth || originalHeight !== displayHeight

  // Only include metadata if there's useful info (resized or has source path)
  if (!wasResized && !sourcePath) {
    return null
  }

  // Build metadata parts
  const parts: string[] = []

  if (sourcePath) {
    parts.push(`source: ${sourcePath}`)
  }

  if (wasResized) {
    const scaleFactor = originalWidth / displayWidth
    parts.push(
      `original ${originalWidth}x${originalHeight}, displayed at ${displayWidth}x${displayHeight}. Multiply coordinates by ${scaleFactor.toFixed(2)} to map to original image.`,
    )
  }

  return `[Image: ${parts.join(', ')}]`
}
