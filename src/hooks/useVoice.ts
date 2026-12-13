type UseVoiceOptions = {
  onTranscript?: (text: string) => void
  onError?: (message: string) => void
  enabled?: boolean
  focusMode?: boolean
}

// Voice input is stubbed in this build: the hook accepts the same options as
// the full implementation so callers type-check, but never activates.
export function useVoice(_options?: UseVoiceOptions): {
  state: 'idle'
  handleKeyEvent: (fallbackMs?: number) => void
} {
  return {
    state: 'idle' as const,
    handleKeyEvent: (_fallbackMs?: number) => {},
  }
}
