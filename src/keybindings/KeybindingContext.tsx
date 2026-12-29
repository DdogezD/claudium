import React, {
  createContext,
  type RefObject,
  useContext,
  useLayoutEffect,
  useMemo,
  useSyncExternalStore,
} from 'react'
import type { Key } from '../ink.js'
import {
  type ChordResolveResult,
  getBindingDisplayText,
  isKeystrokeBound,
  resolveKeyWithChordState,
} from './resolver.js'
import type {
  KeybindingContextName,
  ParsedBinding,
  ParsedKeystroke,
} from './types.js'

/** Handler registration for action callbacks */
type HandlerRegistration = {
  action: string
  context: KeybindingContextName
  handler: () => void
}

type KeybindingContextValue = {
  /** Resolve a key input to an action name (with chord support) */
  resolve: (
    input: string,
    key: Key,
    activeContexts: KeybindingContextName[],
  ) => ChordResolveResult

  /** Update the pending chord state */
  setPendingChord: (pending: ParsedKeystroke[] | null) => void

  /** Get display text for an action (e.g., "ctrl+t") */
  getDisplayText: (
    action: string,
    context: KeybindingContextName,
  ) => string | undefined

  /** All parsed bindings (for help display) */
  bindings: ParsedBinding[]

  /** Current pending chord keystrokes (null if not in a chord) */
  pendingChord: ParsedKeystroke[] | null

  /** Currently active keybinding contexts (for priority resolution) */
  activeContexts: Set<KeybindingContextName>

  /** Register a context as active (call on mount) */
  registerActiveContext: (context: KeybindingContextName) => void

  /** Unregister a context (call on unmount) */
  unregisterActiveContext: (context: KeybindingContextName) => void

  /** Register a handler for an action (used by useKeybinding) */
  registerHandler: (registration: HandlerRegistration) => () => void

  /** Invoke a handler for an action. Prefers handlers whose context is
   *  active; otherwise falls back to `options.context` when given (clickable
   *  key hints invoke actions they don't own the keybinding entry for). */
  invokeAction: (
    action: string,
    options?: { context?: KeybindingContextName },
  ) => boolean

  /**
   * True when a single keystroke currently resolves to an action in any
   * active/registered context (plus optional extra contexts). Used to decide
   * whether ← is free for "back" navigation and hints must fall back to Esc.
   */
  isKeystrokeOccupied: (
    keystroke: string,
    extraContexts?: KeybindingContextName[],
  ) => boolean
}

const KeybindingContext = createContext<KeybindingContextValue | null>(null)

// Bumped whenever handler/context registrations change so consumers that
// inspect keybinding occupancy (hints/back-key logic) re-render. Effects
// register handlers after the render that created them, so reading the
// registry once during render would otherwise miss them.
let registrationVersion = 0
const registrationListeners = new Set<() => void>()

function bumpRegistrationVersion(): void {
  registrationVersion++
  for (const listener of registrationListeners) listener()
}

function subscribeRegistration(listener: () => void): () => void {
  registrationListeners.add(listener)
  return () => {
    registrationListeners.delete(listener)
  }
}

function getRegistrationVersion(): number {
  return registrationVersion
}

/** Reactive revision for components that depend on live keybinding registrations. */
export function useKeybindingRegistrationVersion(): number {
  return useSyncExternalStore(subscribeRegistration, getRegistrationVersion)
}

type ProviderProps = {
  bindings: ParsedBinding[]
  /** Ref for immediate access to pending chord (avoids React state delay) */
  pendingChordRef: RefObject<ParsedKeystroke[] | null>
  /** State value for re-renders (UI updates) */
  pendingChord: ParsedKeystroke[] | null
  setPendingChord: (pending: ParsedKeystroke[] | null) => void
  activeContexts: Set<KeybindingContextName>
  registerActiveContext: (context: KeybindingContextName) => void
  unregisterActiveContext: (context: KeybindingContextName) => void
  /** Ref to handler registry (used by ChordInterceptor) */
  handlerRegistryRef: RefObject<Map<string, Set<HandlerRegistration>>>
  children: React.ReactNode
}

export function KeybindingProvider({
  bindings,
  pendingChordRef,
  pendingChord,
  setPendingChord,
  activeContexts,
  registerActiveContext,
  unregisterActiveContext,
  handlerRegistryRef,
  children,
}: ProviderProps): React.ReactNode {
  const value = useMemo<KeybindingContextValue>(() => {
    const getDisplay = (action: string, context: KeybindingContextName) =>
      getBindingDisplayText(action, context, bindings)

    // Register a handler for an action
    const registerHandler = (registration: HandlerRegistration) => {
      const registry = handlerRegistryRef.current
      if (!registry) return () => {}

      if (!registry.has(registration.action)) {
        registry.set(registration.action, new Set())
      }
      registry.get(registration.action)!.add(registration)
      bumpRegistrationVersion()

      // Return unregister function
      return () => {
        const handlers = registry.get(registration.action)
        if (handlers) {
          handlers.delete(registration)
          if (handlers.size === 0) {
            registry.delete(registration.action)
          }
        }
        bumpRegistrationVersion()
      }
    }

    // Whether a single keystroke is currently owned by any action in an
    // active or registered context. extraContexts lets a caller include
    // contexts it is about to treat as active (e.g. Footer/Select hints).
    const isKeystrokeOccupied = (
      keystroke: string,
      extraContexts: KeybindingContextName[] = [],
    ): boolean => {
      const contexts = new Set<KeybindingContextName>([
        ...activeContexts,
        ...extraContexts,
        'Global',
      ])
      return isKeystrokeBound(keystroke, [...contexts], bindings)
    }

    // Invoke a handler for an action
    const invokeAction = (
      action: string,
      options?: { context?: KeybindingContextName },
    ): boolean => {
      const registry = handlerRegistryRef.current
      if (!registry) return false

      const handlers = registry.get(action)
      if (!handlers || handlers.size === 0) return false

      // Find handlers whose context is active
      for (const registration of handlers) {
        if (activeContexts.has(registration.context)) {
          registration.handler()
          return true
        }
      }
      // Fallback for callers that know which context owns the action (e.g.
      // clicking a key hint in the footer) — contexts like Chat are resolved
      // per-keybinding-hook, not tracked in activeContexts.
      if (options?.context) {
        for (const registration of handlers) {
          if (registration.context === options.context) {
            registration.handler()
            return true
          }
        }
      }
      return false
    }

    return {
      // Use ref for immediate access to pending chord, avoiding React state delay
      // This is critical for chord sequences where the second key might be pressed
      // before React re-renders with the updated pendingChord state
      resolve: (input, key, contexts) =>
        resolveKeyWithChordState(
          input,
          key,
          contexts,
          bindings,
          pendingChordRef.current,
        ),
      setPendingChord,
      getDisplayText: getDisplay,
      bindings,
      pendingChord,
      activeContexts,
      registerActiveContext,
      unregisterActiveContext,
      registerHandler,
      invokeAction,
      isKeystrokeOccupied,
    }
  }, [
    bindings,
    pendingChordRef,
    pendingChord,
    setPendingChord,
    activeContexts,
    registerActiveContext,
    unregisterActiveContext,
    handlerRegistryRef,
  ])

  return (
    <KeybindingContext.Provider value={value}>
      {children}
    </KeybindingContext.Provider>
  )
}

export function useKeybindingContext(): KeybindingContextValue {
  const ctx = useContext(KeybindingContext)
  if (!ctx) {
    throw new Error(
      'useKeybindingContext must be used within KeybindingProvider',
    )
  }
  return ctx
}

/**
 * Optional hook that returns undefined outside of KeybindingProvider.
 * Useful for components that may render before provider is available.
 */
export function useOptionalKeybindingContext(): KeybindingContextValue | null {
  return useContext(KeybindingContext)
}

/**
 * Hook to register a keybinding context as active while the component is mounted.
 *
 * When a context is registered, its keybindings take precedence over Global bindings.
 * This allows context-specific bindings (like ThemePicker's ctrl+t) to override
 * global bindings (like the todo toggle) when the context is active.
 *
 * @example
 * ```tsx
 * function ThemePicker() {
 *   useRegisterKeybindingContext('ThemePicker')
 *   // Now ThemePicker's ctrl+t binding takes precedence over Global
 * }
 * ```
 */
export function useRegisterKeybindingContext(
  context: KeybindingContextName,
  isActive: boolean = true,
): void {
  const keybindingContext = useOptionalKeybindingContext()

  useLayoutEffect(() => {
    if (!keybindingContext || !isActive) return

    keybindingContext.registerActiveContext(context)
    bumpRegistrationVersion()
    return () => {
      keybindingContext.unregisterActiveContext(context)
      bumpRegistrationVersion()
    }
  }, [context, keybindingContext, isActive])
}
