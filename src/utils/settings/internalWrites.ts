import { createHash } from 'node:crypto'
import fs from 'node:fs'
import { normalize } from 'node:path'

// Shared by the settings writer and watcher without importing either module.
// Normalize keys on both sides because chokidar uses forward slashes on Windows.
const pendingWrites = new Map<string, { timestamp: number; digest: string }>()

function digest(content: string | Buffer): string {
  return createHash('sha256').update(content).digest('hex')
}

/** Call after a successful write, with the exact UTF-8 text that was written. */
export function markInternalWrite(path: string, content: string): void {
  pendingWrites.set(normalize(path), {
    timestamp: Date.now(),
    digest: digest(content),
  })
}

/** The first stable event consumes the mark, even if a later writer won. */
export function consumeInternalWrite(path: string, windowMs: number): boolean {
  const key = normalize(path)
  const mark = pendingWrites.get(key)
  if (!mark) return false
  pendingWrites.delete(key)
  if (Date.now() - mark.timestamp >= windowMs) return false

  try {
    return digest(fs.readFileSync(key)) === mark.digest
  } catch {
    return false
  }
}

export function clearInternalWrites(): void {
  pendingWrites.clear()
}
