import type { DOMElement } from './dom.js'
import type { Rectangle } from './layout/geometry.js'

/**
 * Cached layout bounds for each rendered node (used for blit + clearing).
 * `top` is the yoga-local getComputedTop() — stored so ScrollBox viewport
 * culling can skip yoga reads for clean children whose position hasn't
 * shifted (O(dirty) instead of O(mounted) first-pass).
 */
export type CachedLayout = {
  x: number
  y: number
  width: number
  height: number
  top?: number
}

export const nodeCache = new WeakMap<DOMElement, CachedLayout>()

/** Rects of removed children that need clearing on next render */
export const pendingClears = new WeakMap<DOMElement, Rectangle[]>()

/**
 * Set when a pendingClear is added for an absolute-positioned node.
 * Signals renderer to disable blit for the next frame: the removed node
 * may have painted over non-siblings (e.g. an overlay over a ScrollBox
 * earlier in tree order), so their blits from prevScreen would restore
 * the overlay's pixels. Normal-flow removals are already handled by
 * hasRemovedChild at the parent level; only absolute positioning paints
 * cross-subtree. Reset at the start of each render.
 */
let absoluteNodeRemoved = false

export function addPendingClear(
  parent: DOMElement,
  rect: Rectangle,
  isAbsolute: boolean,
): void {
  const existing = pendingClears.get(parent)
  if (existing) {
    existing.push(rect)
  } else {
    pendingClears.set(parent, [rect])
  }
  if (isAbsolute) {
    absoluteNodeRemoved = true
  }
}

export function consumeAbsoluteRemovedFlag(): boolean {
  const had = absoluteNodeRemoved
  absoluteNodeRemoved = false
  return had
}

/**
 * Previous-frame rects of position:absolute nodes that became dirty this
 * frame (hover repaint, text or width change). Their old pixels live in
 * prevScreen underneath normal-flow siblings; when those siblings re-blit
 * from prevScreen, the old overlay cells come back as ghosts (stale grey
 * blocks left behind when the pill narrows over CJK text). The renderer
 * skips blits for any node whose cached rect overlaps one of these rects,
 * forcing that region to redraw from the DOM.
 */
const absoluteDirtyRects: Rectangle[] = []

export function markAbsoluteNodeDirty(node: DOMElement): void {
  const cached = nodeCache.get(node)
  if (!cached) return
  absoluteDirtyRects.push({
    x: cached.x,
    y: cached.y,
    width: cached.width,
    height: cached.height,
  })
}

export function consumeAbsoluteDirtyRects(): Rectangle[] {
  if (absoluteDirtyRects.length === 0) return []
  const rects = absoluteDirtyRects.slice()
  absoluteDirtyRects.length = 0
  return rects
}
