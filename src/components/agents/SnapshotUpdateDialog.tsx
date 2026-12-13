import { useEffect } from 'react'

type Props = {
  agentType: string
  scope: unknown
  snapshotTimestamp: string
  onComplete: (choice: 'merge' | 'keep' | 'replace') => void
  onCancel: () => void
}

/**
 * Stub: builds the merge prompt for the AGENT_MEMORY_SNAPSHOT path (feature
 * gated, not implemented in this build). Returns an empty prompt.
 */
export function buildMergePrompt(_agentType: string, _memory: unknown): string {
  return ''
}

export function SnapshotUpdateDialog({ onCancel }: Props) {
  useEffect(() => {
    onCancel()
  }, [onCancel])

  return null
}
