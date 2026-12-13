export function createSTTStream() { return null }

// Streaming STT is unavailable in this build (no Claude.ai backend). Callers
// gate voice mode on this, so return false.
export function isVoiceStreamAvailable(): boolean {
  return false
}
