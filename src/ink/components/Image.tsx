import '../global.d.ts'
import React, { useContext, useEffect, useMemo, useState } from 'react'
import { stat, readFile } from 'fs/promises'
import { logForDebugging } from '../../utils/debug.js'
import Box from './Box.js'
import {
  detectTerminalImageSupport,
  encodeTerminalImage,
  isTerminalImageAnchor,
  probeTerminalImageSupport,
  registerTerminalImage,
  subscribeTerminalImageSupport,
  type EncodedTerminalImage,
  type TerminalImageLayoutOptions,
  type TerminalImageProtocol,
  type TerminalImageSupport,
} from '../../utils/terminalImage.js'
import StdinContext from './StdinContext.js'
import { TerminalSizeContext } from './TerminalSizeContext.js'

export type ImageProps = {
  /** Absolute path to the image file to display. */
  path: string | null | undefined
  /** Maximum width in terminal cells (default: fit terminal, capped at 40). */
  maxCols?: number
  /** Maximum height in terminal cells (default: 10). */
  maxRows?: number
  /** Explicit cell target; overrides maxCols/maxRows on that axis. */
  cols?: number
  rows?: number
  cellWidth?: number
  cellHeight?: number
  /** Optional background color for transparent pixels (Sixel). */
  background?: string | [number, number, number]
  /** Rendered by the caller when inline images are unavailable. */
  fallback?: React.ReactNode
  /** Fullscreen click handler — e.g. open the image file in the default viewer. */
  onClick?: () => void
}

type ResolvedImage = {
  token: string
  cols: number
  rows: number
}

type CacheEntry = {
  encoded: EncodedTerminalImage
  token: string
  cols: number
  rows: number
}

const imageCache = new Map<string, CacheEntry>()
const MAX_IMAGE_CACHE = 64

function cacheKey(
  path: string,
  mtimeMs: number,
  size: number,
  protocol: TerminalImageProtocol,
  options: TerminalImageLayoutOptions,
  multiplexer: string | null,
): string {
  return [
    path,
    mtimeMs,
    size,
    protocol,
    multiplexer ?? '',
    options.maxCols ?? '',
    options.maxRows ?? '',
    options.cols ?? '',
    options.rows ?? '',
    options.cellWidth ?? '',
    options.cellHeight ?? '',
  ].join('|')
}

function remember(key: string, entry: CacheEntry): void {
  imageCache.set(key, entry)
  if (imageCache.size > MAX_IMAGE_CACHE) {
    const oldest = imageCache.keys().next().value
    if (oldest !== undefined) imageCache.delete(oldest)
  }
}

/** Clear the component cache. Exported for tests. */
export function clearTerminalImageCache(): void {
  imageCache.clear()
}

export function useTerminalImageSupport(): TerminalImageSupport {
  const [support, setSupport] = useState<TerminalImageSupport>(() =>
    detectTerminalImageSupport(process.env),
  )
  useEffect(() => {
    const refresh = () => setSupport(detectTerminalImageSupport(process.env))
    refresh()
    return subscribeTerminalImageSupport(refresh)
  }, [])
  return support
}

/**
 * Displays an image inline as terminal graphics when the terminal supports
 * Sixel, Kitty graphics or iTerm2 inline images. Reserves a terminal-cell
 * rectangle and lets the renderer emit the escape sequence; otherwise renders
 * `fallback` unchanged.
 */
export function Image({
  path,
  maxCols,
  maxRows = 10,
  cols,
  rows,
  cellWidth,
  cellHeight,
  background,
  fallback = null,
  onClick,
}: ImageProps): React.ReactNode {
  const support = useTerminalImageSupport()
  const terminalSize = useContext(TerminalSizeContext)
  const { internal_querier: querier } = useContext(StdinContext)
  const [resolved, setResolved] = useState<ResolvedImage | null>(null)

  const effectiveMaxCols = useMemo(() => {
    if (maxCols !== undefined) return maxCols
    const columns = terminalSize?.columns ?? 80
    return Math.max(8, Math.min(40, columns - 8))
  }, [maxCols, terminalSize?.columns])

  // Optional DA1 attributes probe when env heuristics found nothing.
  useEffect(() => {
    if (support.protocol !== null) return
    if (support.reason === 'override-off' || support.reason === 'multiplexer-conservative') {
      return
    }
    if (!querier) return
    void probeTerminalImageSupport(querier).catch(error => {
      logForDebugging(`terminal image DA1 probe failed: ${error}`)
    })
  }, [support.protocol, support.reason, querier])

  const protocol = support.protocol
  useEffect(() => {
    let cancelled = false
    if (!path || !protocol) {
      setResolved(null)
      return
    }
    const layoutOptions: TerminalImageLayoutOptions = {
      maxCols: effectiveMaxCols,
      maxRows,
      cols,
      rows,
      cellWidth,
      cellHeight,
    }
    async function load(): Promise<void> {
      try {
        const info = await stat(path as string)
        if (!info.isFile()) {
          if (!cancelled) setResolved(null)
          return
        }
        const key = cacheKey(
          path as string,
          info.mtimeMs,
          info.size,
          protocol as TerminalImageProtocol,
          layoutOptions,
          support.multiplexer,
        )
        let entry = imageCache.get(key)
        if (!entry || !isTerminalImageAnchor(entry.token)) {
          const buffer = await readFile(path as string)
          const encoded = await encodeTerminalImage(
            buffer,
            protocol as TerminalImageProtocol,
            {
              ...layoutOptions,
              background,
              multiplexer: support.multiplexer,
            },
          )
          const registered = registerTerminalImage(encoded)
          entry = {
            encoded,
            token: registered.token,
            cols: registered.cols,
            rows: registered.rows,
          }
          remember(key, entry)
        }
        if (!cancelled) {
          setResolved({
            token: entry.token,
            cols: entry.cols,
            rows: entry.rows,
          })
        }
      } catch (error) {
        logForDebugging(`terminal image load failed for ${path}: ${error}`)
        if (!cancelled) setResolved(null)
      }
    }
    void load()
    return () => {
      cancelled = true
    }
  }, [
    path,
    protocol,
    effectiveMaxCols,
    maxRows,
    cols,
    rows,
    cellWidth,
    cellHeight,
    background,
    support.multiplexer,
  ])

  if (!protocol || !resolved) {
    return <>{fallback}</>
  }

  if (onClick) {
    return (
      <Box
        onClick={onClick}
        width={resolved.cols}
        height={resolved.rows}
        flexGrow={0}
        flexShrink={0}
        flexDirection="column"
      >
        <ink-box
          terminalImageToken={resolved.token}
          style={{
            width: resolved.cols,
            height: resolved.rows,
            flexGrow: 0,
            flexShrink: 0,
          }}
        />
      </Box>
    )
  }

  return (
    <ink-box
      terminalImageToken={resolved.token}
      style={{
        width: resolved.cols,
        height: resolved.rows,
        flexGrow: 0,
        flexShrink: 0,
      }}
    />
  )
}

export default Image
