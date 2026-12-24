import { expect, test } from 'bun:test'
import React from 'react'
import { Writable } from 'node:stream'
import type { DOMElement } from '../dom.js'
import instances from '../instances.js'
import ScrollBox, { type ScrollBoxHandle } from './ScrollBox.js'
import { renderSync } from '../root.js'

// The ScrollBox callback ref must be identity-stable. An inline arrow is a
// new function each render, so React detaches it (calls with null) in the
// mutation phase before re-attaching in layout. Child useLayoutEffects run
// BEFORE the host ref re-attaches, so setClampBounds() would execute against
// domRef.current === null and silently leave stale clamp bounds behind — a
// stuck black viewport after jump-to-bottom / repinScroll.
function findScrollNode(node: DOMElement): DOMElement | null {
  if (node.style?.overflowY === 'scroll') return node
  for (const child of node.childNodes) {
    if (child.nodeName === '#text') continue
    const found = findScrollNode(child as DOMElement)
    if (found) return found
  }
  return null
}

test('child layout-effect clamp writes land on the DOM node after re-render', async () => {
  const scrollRef = React.createRef<ScrollBoxHandle>()

  function Child({ tick }: { tick: number }): React.ReactNode {
    // Runs BEFORE the parent host ref re-attaches on a re-render.
    React.useLayoutEffect(() => {
      scrollRef.current?.setClampBounds(10 + tick, 20 + tick)
    })
    return null
  }

  function App() {
    const [tick, setTick] = React.useState(0)
    React.useEffect(() => {
      if (tick < 3) setTick(t => t + 1)
    }, [tick])
    return (
      <ScrollBox ref={scrollRef} height={5} width={20}>
        <Child tick={tick} />
      </ScrollBox>
    )
  }

  const stdout = Object.assign(
    new Writable({
      write(_chunk, _encoding, done) {
        done()
      },
    }),
    { columns: 40, rows: 10, isTTY: true },
  ) as unknown as NodeJS.WriteStream

  const app = renderSync(<App />, {
    stdout,
    patchConsole: false,
    exitOnCtrlC: false,
  })
  try {
    // Let the chained re-renders (tick 0 → 3) settle.
    await new Promise(resolve => setTimeout(resolve, 150))
    const ink = instances.get(stdout) as unknown as { rootNode: DOMElement }
    const scrollNode = findScrollNode(ink.rootNode)
    expect(scrollNode).not.toBeNull()
    // tick=3 was the last committed render; its layout effect wrote 13/23.
    expect(scrollNode!.scrollClampMin).toBe(13)
    expect(scrollNode!.scrollClampMax).toBe(23)
  } finally {
    app.unmount()
  }
})
