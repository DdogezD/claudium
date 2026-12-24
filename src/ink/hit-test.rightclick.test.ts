import { expect, test } from 'bun:test'
import { appendChildNode, createNode, type DOMElement } from './dom.js'
import { dispatchRightClick } from './hit-test.js'
import { nodeCache } from './node-cache.js'

function box(rect: {
  x: number
  y: number
  width: number
  height: number
}): DOMElement {
  const node = createNode('ink-box')
  nodeCache.set(node, rect)
  return node
}

test('dispatchRightClick bubbles from the deepest hit node and sets local coords', () => {
  const root = box({ x: 0, y: 0, width: 20, height: 10 })
  const child = box({ x: 2, y: 3, width: 8, height: 2 })
  appendChildNode(root, child)

  const calls: Array<{ target: string; localCol: number; localRow: number }> = []
  root._eventHandlers = {
    onRightClick: (e: { localCol: number; localRow: number }) => {
      calls.push({ target: 'root', localCol: e.localCol, localRow: e.localRow })
    },
  }
  child._eventHandlers = {
    onRightClick: (e: { localCol: number; localRow: number }) => {
      calls.push({ target: 'child', localCol: e.localCol, localRow: e.localRow })
    },
  }

  expect(dispatchRightClick(root, 5, 4)).toBe(true)
  expect(calls).toEqual([
    { target: 'child', localCol: 3, localRow: 1 },
    { target: 'root', localCol: 5, localRow: 4 },
  ])
})

test('dispatchRightClick stops bubbling on stopImmediatePropagation', () => {
  const root = box({ x: 0, y: 0, width: 20, height: 10 })
  const child = box({ x: 2, y: 3, width: 8, height: 2 })
  appendChildNode(root, child)

  let rootCalled = false
  root._eventHandlers = {
    onRightClick: () => {
      rootCalled = true
    },
  }
  let childCalled = false
  child._eventHandlers = {
    onRightClick: (e: { stopImmediatePropagation: () => void }) => {
      childCalled = true
      e.stopImmediatePropagation()
    },
  }

  expect(dispatchRightClick(root, 5, 4)).toBe(true)
  expect(childCalled).toBe(true)
  expect(rootCalled).toBe(false)
})

test('dispatchRightClick returns false when no handler is hit', () => {
  const root = box({ x: 0, y: 0, width: 20, height: 10 })
  expect(dispatchRightClick(root, 5, 4)).toBe(false)
  expect(dispatchRightClick(root, 50, 4)).toBe(false)
})
