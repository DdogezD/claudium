import React, { useEffect, useRef, useState } from 'react'
import { useAppState, useSetAppState } from '../state/AppState.js'
import type { AppState } from '../state/AppStateStore.js'

const TICK_MS = 500
const BUBBLE_SHOW = 20 // ticks → ~10s at 500ms

export const MIN_COLS_FOR_FULL_SPRITE = 100

// Width the sprite area consumes. PromptInput subtracts this so text wraps
// correctly. In fullscreen the bubble floats over scrollback (no extra
// width); in non-fullscreen it sits inline and needs BUBBLE_WIDTH more.
// Narrow terminals: 0 — REPL.tsx stacks the one-liner on its own row
// (above input in fullscreen, below in scrollback), so no reservation.
export function companionReservedColumns(
  terminalColumns: number,
  speaking: boolean,
): number {
  return 0
}

export function CompanionSprite(): React.ReactNode {
  const reaction = useAppState(s => s.companionReaction)
  const petAt = useAppState(s => s.companionPetAt)
  const setAppState = useSetAppState()
  const [tick, setTick] = useState(0)
  const lastSpokeTick = useRef(0)
  // Sync-during-render (not useEffect) so the first post-pet render already
  // has petStartTick=tick and petAge=0 — otherwise frame 0 is skipped.
  const [{ petStartTick, forPetAt }, setPetStart] = useState({
    petStartTick: 0,
    forPetAt: petAt,
  })
  if (petAt !== forPetAt) {
    setPetStart({ petStartTick: tick, forPetAt: petAt })
  }

  useEffect(() => {
    const timer = setInterval(
      setT => setT((t: number) => t + 1),
      TICK_MS,
      setTick,
    )
    return () => clearInterval(timer)
  }, [])

  useEffect(() => {
    if (!reaction) return
    lastSpokeTick.current = tick
    const timer = setTimeout(
      setA =>
        setA((prev: AppState) =>
          prev.companionReaction === undefined
            ? prev
            : { ...prev, companionReaction: undefined },
        ),
      BUBBLE_SHOW * TICK_MS,
      setAppState,
    )
    return () => clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- tick intentionally captured at reaction-change, not tracked
  }, [reaction, setAppState])

  return null
}

// Floating bubble overlay for fullscreen mode. Mounted in FullscreenLayout's
// bottomFloat slot (outside the overflowY:hidden clip) so it can extend into
// the ScrollBox region. CompanionSprite owns the clear-after-10s timer; this
// just reads companionReaction and renders the fade.
export function CompanionFloatingBubble(): React.ReactNode {
  const reaction = useAppState(s => s.companionReaction)
  const [{ tick, forReaction }, setTick] = useState({
    tick: 0,
    forReaction: reaction,
  })

  // Reset tick synchronously when reaction changes (not in useEffect, which
  // runs post-render and would show one stale-faded frame). Storing the
  // reaction the tick is counting FOR alongside the tick itself means the
  // fade computation never sees a tick from a previous reaction.
  if (reaction !== forReaction) {
    setTick({ tick: 0, forReaction: reaction })
  }

  useEffect(() => {
    if (!reaction) return
    const timer = setInterval(
      set => set(s => ({ ...s, tick: s.tick + 1 })),
      TICK_MS,
      setTick,
    )
    return () => clearInterval(timer)
  }, [reaction])

  return null
}
