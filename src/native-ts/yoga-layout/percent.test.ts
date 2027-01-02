import { expect, test } from 'bun:test'
import Yoga, { Edge, FlexDirection } from './index.js'

function paddedParent(opts: {
  paddingX?: number
  paddingTop?: number
  paddingBottom?: number
  borderX?: number
}): { root: ReturnType<typeof Yoga.Node.create>; parent: ReturnType<typeof Yoga.Node.create> } {
  const root = Yoga.Node.create()
  root.setWidth(80)
  root.setHeight(24)
  root.setFlexDirection(FlexDirection.Column)
  const parent = Yoga.Node.create()
  parent.setFlexGrow(1)
  parent.setFlexDirection(FlexDirection.Column)
  const px = opts.paddingX ?? 0
  if (px > 0) {
    parent.setPadding(Edge.Left, px)
    parent.setPadding(Edge.Right, px)
  }
  if (opts.paddingTop) parent.setPadding(Edge.Top, opts.paddingTop)
  if (opts.paddingBottom) parent.setPadding(Edge.Bottom, opts.paddingBottom)
  if (opts.borderX) {
    parent.setBorder(Edge.Left, opts.borderX)
    parent.setBorder(Edge.Right, opts.borderX)
  }
  root.insertChild(parent, 0)
  return { root, parent }
}

test('percent width resolves against the padded parent content box', () => {
  const { root, parent } = paddedParent({
    paddingX: 2,
    borderX: 1,
  })
  const child = Yoga.Node.create()
  child.setWidthPercent(100)
  child.setHeight(1)
  parent.insertChild(child, 0)
  root.calculateLayout(80, 24)
  // 80 - 2*2 padding - 1*2 border = 74
  expect(child.getComputedLeft()).toBe(3)
  expect(child.getComputedWidth()).toBe(74)
})

test('percent height resolves against the padded parent content box', () => {
  const { root, parent } = paddedParent({
    paddingTop: 1,
    paddingBottom: 3,
  })
  const child = Yoga.Node.create()
  child.setWidth(10)
  child.setHeightPercent(100)
  parent.insertChild(child, 0)
  root.calculateLayout(80, 24)
  expect(child.getComputedTop()).toBe(1)
  expect(child.getComputedHeight()).toBe(20)
})

test('auto-stretched child fills the padded content box', () => {
  const { root, parent } = paddedParent({ paddingX: 2 })
  const child = Yoga.Node.create()
  child.setHeight(1)
  parent.insertChild(child, 0)
  root.calculateLayout(80, 24)
  expect(child.getComputedLeft()).toBe(2)
  expect(child.getComputedWidth()).toBe(76)
})
