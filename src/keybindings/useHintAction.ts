import { useMemo } from 'react'
import { useOptionalKeybindingContext } from './KeybindingContext.js'
import type { KeybindingContextName } from './types.js'

/**
 * Returns a click handler that invokes the registered keybinding handler for
 * `action` in `context`, so a clickable key hint reuses the exact keyboard
 * handler. Returns undefined when no KeybindingProvider is mounted (isolated
 * component tests), keeping hints non-clickable there.
 */
export function useHintAction(
  action: string,
  context: KeybindingContextName,
): (() => void) | undefined {
  const keybindingContext = useOptionalKeybindingContext()
  return useMemo(
    () =>
      keybindingContext
        ? () => {
            keybindingContext.invokeAction(action, { context })
          }
        : undefined,
    [keybindingContext, action, context],
  )
}
