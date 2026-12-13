/**
 * Versioned messages recording command-queue mutations to the session
 * transcript. Written by `utils/messageQueueManager.ts` via
 * `recordQueueOperation`.
 */

export type QueueOperation = 'enqueue' | 'dequeue' | 'remove' | 'popAll'

export type QueueOperationMessage = {
  type: 'queue-operation'
  operation: QueueOperation
  timestamp: string
  sessionId: string
  /** Command text, when the queued value was a string. */
  content?: string
}
