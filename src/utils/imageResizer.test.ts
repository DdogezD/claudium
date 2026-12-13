import { beforeAll, describe, expect, test } from 'bun:test'
import { API_IMAGE_MAX_BASE64_SIZE, IMAGE_MAX_HEIGHT, IMAGE_MAX_WIDTH } from '../constants/apiLimits.js'
import {
  compressImageBuffer,
  convertImageToSupportedFormat,
  createThumbnailBuffer,
  ImageResizeError,
  maybeResizeAndDownsampleImageBuffer,
} from './imageResizer.js'

type EncodedImages = Record<'png' | 'jpg' | 'gif' | 'bmp' | 'webp', Buffer>
const images = {} as EncodedImages
const oversized = {} as EncodedImages

async function encode(
  format: string,
  width: number,
  height: number,
  color = 0x3366ffff,
): Promise<Buffer> {
  const { Jimp } = await import('jimp')
  const image = new Jimp({ width, height, color })
  if (format === 'png') return image.getBuffer('image/png')
  if (format === 'gif') return image.getBuffer('image/gif')
  if (format === 'bmp') return image.getBuffer('image/bmp')
  if (format === 'jpg') return image.getBuffer('image/jpeg', { quality: 80 })
  throw new Error(`no encoder for ${format}`)
}

beforeAll(async () => {
  for (const format of ['png', 'jpg', 'gif', 'bmp'] as const) {
    images[format] = await encode(format, 320, 200)
    oversized[format] = await encode(format, 3000, 1000)
  }

  // Hand-built VP8X WebP headers — jimp cannot decode WebP, which is what the
  // fallback must reject gracefully once the image exceeds the dimension cap.
  const makeWebpHeader = (width: number, height: number): Buffer => {
    const webp = Buffer.alloc(30)
    webp.write('RIFF', 0, 'ascii')
    webp.writeUInt32LE(22, 4)
    webp.write('WEBP', 8, 'ascii')
    webp.write('VP8X', 12, 'ascii')
    webp.writeUInt32LE(10, 16)
    webp.writeUIntLE(width - 1, 24, 3)
    webp.writeUIntLE(height - 1, 27, 3)
    return webp
  }
  images.webp = makeWebpHeader(320, 200)
  oversized.webp = makeWebpHeader(3000, 1000)
})

describe('maybeResizeAndDownsampleImageBuffer', () => {
  test('passes images within the API limits through untouched', async () => {
    const result = await maybeResizeAndDownsampleImageBuffer(
      images.png,
      images.png.length,
    )
    expect(result.buffer.equals(images.png)).toBe(true)
    expect(result.mediaType).toBe('png')
    expect(result.dimensions).toEqual({
      originalWidth: 320,
      originalHeight: 200,
      displayWidth: 320,
      displayHeight: 200,
    })
  })

  test('downsamples oversized PNGs to the API dimension cap', async () => {
    const result = await maybeResizeAndDownsampleImageBuffer(
      oversized.png,
      oversized.png.length,
    )
    expect(result.dimensions?.originalWidth).toBe(3000)
    expect(result.dimensions?.displayWidth).toBe(IMAGE_MAX_WIDTH)
    expect(result.dimensions?.displayHeight).toBe(Math.round((1000 * IMAGE_MAX_WIDTH) / 3000))
    expect(result.mediaType).toBe('png')
  })

  test('downsamples oversized JPEGs', async () => {
    const result = await maybeResizeAndDownsampleImageBuffer(
      oversized.jpg,
      oversized.jpg.length,
    )
    expect(result.dimensions?.displayWidth).toBe(IMAGE_MAX_WIDTH)
    expect(result.mediaType).toBe('jpeg')
  })

  test('downsamples oversized GIFs', async () => {
    const result = await maybeResizeAndDownsampleImageBuffer(
      oversized.gif,
      oversized.gif.length,
    )
    expect(result.dimensions?.displayWidth).toBe(IMAGE_MAX_WIDTH)
    expect(result.mediaType).toBe('gif')
  })

  test('converts BMP to PNG even when within limits', async () => {
    const result = await maybeResizeAndDownsampleImageBuffer(
      images.bmp,
      images.bmp.length,
    )
    expect(result.mediaType).toBe('png')
    expect(result.buffer[1]).toBe(0x50) // PNG signature
  })

  test('passes oversized-but-small WebP through, since the API downsamples it', async () => {
    const result = await maybeResizeAndDownsampleImageBuffer(
      oversized.webp,
      oversized.webp.length,
    )
    expect(result.buffer.equals(oversized.webp)).toBe(true)
    expect(result.mediaType).toBe('webp')
    expect(result.dimensions?.displayWidth).toBe(3000)
  })

  test('rejects undecodable formats over the 5MB base64 budget', () => {
    // A WebP header padded past the 5MB base64 limit but undecodable by jimp.
    const huge = Buffer.alloc(Math.ceil((API_IMAGE_MAX_BASE64_SIZE * 3) / 4) + 16)
    oversized.webp.copy(huge)
    return expect(
      maybeResizeAndDownsampleImageBuffer(huge, huge.length),
    ).rejects.toBeInstanceOf(ImageResizeError)
  })

  test('throws on empty buffers', () => {
    return expect(
      maybeResizeAndDownsampleImageBuffer(Buffer.alloc(0), 0),
    ).rejects.toBeInstanceOf(ImageResizeError)
  })
})

describe('compressImageBuffer', () => {
  test('shrinks an oversized image below the byte budget', async () => {
    const big = await encode('png', 1600, 1200)
    const maxBytes = Math.min(80_000, API_IMAGE_MAX_BASE64_SIZE)
    const result = await compressImageBuffer(big, maxBytes)
    expect(Buffer.from(result.base64, 'base64').length).toBeLessThanOrEqual(maxBytes)
  })

  test('returns the original bytes when already within budget', async () => {
    const result = await compressImageBuffer(images.png, 10 * 1024 * 1024)
    expect(result.base64).toBe(images.png.toString('base64'))
    expect(result.mediaType).toBe('image/png')
  })
})

describe('createThumbnailBuffer', () => {
  test('downscales so the longest edge fits', async () => {
    const thumb = await createThumbnailBuffer(oversized.png, 400)
    expect(thumb).not.toBeNull()
    const { Jimp } = await import('jimp')
    const decoded = await Jimp.read(thumb!)
    expect(Math.max(decoded.bitmap.width, decoded.bitmap.height)).toBeLessThanOrEqual(400)
  })

  test('returns null for scalable formats jimp cannot decode', async () => {
    expect(await createThumbnailBuffer(images.webp, 400)).toBeNull()
  })
})

describe('convertImageToSupportedFormat', () => {
  test('leaves supported formats unchanged', async () => {
    expect((await convertImageToSupportedFormat(images.png)).equals(images.png)).toBe(true)
  })

  test('re-encodes BMP as PNG', async () => {
    const converted = await convertImageToSupportedFormat(images.bmp)
    expect(converted[0]).toBe(0x89)
    expect(converted[1]).toBe(0x50)
  })
})

describe('API limit constants sanity', () => {
  test('dimension caps are positive and equal', () => {
    expect(IMAGE_MAX_WIDTH).toBeGreaterThan(0)
    expect(IMAGE_MAX_WIDTH).toBe(IMAGE_MAX_HEIGHT)
  })
})
