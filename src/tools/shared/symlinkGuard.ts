import * as fs from 'fs'
import { open, type FileHandle } from 'fs/promises'
import { basename, dirname, join, normalize } from 'path'
import { detectLineEndingsForString, type LineEndingType } from '../../utils/fileRead.js'
import {
  getFsImplementation,
  resolveDeepestExistingAncestorSync,
} from '../../utils/fsOperations.js'
import { isEnvTruthy } from '../../utils/envUtils.js'
import { expandPath } from '../../utils/path.js'

const O_NOFOLLOW = fs.constants.O_NOFOLLOW ?? 0
const O_DIRECTORY = fs.constants.O_DIRECTORY ?? 0
const MAX_GUARD_SNAPSHOTS = 512

export type FileIdentity = {
  dev: number
  ino: number
}

export type FileGuardSnapshot = {
  logicalPath: string
  resolvedPath: string
  existed: boolean
  isSpecial: boolean
  isUnc: boolean
  createdAt: number
}

export class FileSymlinkGuardError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message)
    this.name = 'FileSymlinkGuardError'
    if (options?.cause !== undefined) {
      ;(this as Error & { cause?: unknown }).cause = options.cause
    }
  }
}

// Snapshots recorded during permission checks, keyed by tool + expanded path.
// A call takes the snapshot once so subsequent direct/open calls can't reuse a
// stale expectation from an earlier tool use.
const guardSnapshots = new Map<string, FileGuardSnapshot>()

function errnoCode(error: unknown): string | undefined {
  return (error as NodeJS.ErrnoException | undefined)?.code
}

function isUncPath(filePath: string): boolean {
  return filePath.startsWith('\\\\') || filePath.startsWith('//')
}

function isSpecialStats(stats: fs.Stats): boolean {
  return (
    stats.isFIFO() ||
    stats.isSocket() ||
    stats.isCharacterDevice() ||
    stats.isBlockDevice()
  )
}

function normalizeForCompare(filePath: string): string {
  let normalized = normalize(filePath).normalize('NFC')
  if (normalized.length > 1 && normalized.endsWith('/')) {
    normalized = normalized.slice(0, -1)
  }
  return process.platform === 'win32' ? normalized.toLowerCase() : normalized
}

function samePath(a: string, b: string): boolean {
  return normalizeForCompare(a) === normalizeForCompare(b)
}

function getEntryStats(filePath: string): fs.Stats | null {
  try {
    return fs.lstatSync(filePath)
  } catch (error) {
    const code = errnoCode(error)
    if (code === 'ENOENT' || code === 'ENOTDIR') {
      return null
    }
    return null
  }
}

function getResolvedState(logicalPath: string): {
  resolvedPath: string
  existed: boolean
  isSpecial: boolean
} {
  if (isUncPath(logicalPath)) {
    return { resolvedPath: logicalPath, existed: false, isSpecial: false }
  }

  const entryStats = getEntryStats(logicalPath)
  if (entryStats) {
    if (isSpecialStats(entryStats)) {
      return { resolvedPath: logicalPath, existed: true, isSpecial: true }
    }

    if (entryStats.isSymbolicLink()) {
      try {
        return {
          resolvedPath: fs.realpathSync(logicalPath),
          existed: true,
          isSpecial: false,
        }
      } catch (error) {
        if (errnoCode(error) === 'ELOOP') {
          // Circular symlink — keep the logical path so the guarded open
          // rejects with ELOOP instead of looping indefinitely.
          return { resolvedPath: logicalPath, existed: false, isSpecial: false }
        }
        const resolved = resolveDeepestExistingAncestorSync(
          getFsImplementation(),
          logicalPath,
        )
        const resolvedPath = resolved ?? logicalPath
        let existed = false
        try {
          fs.statSync(resolvedPath)
          existed = true
        } catch {
          existed = false
        }
        return { resolvedPath, existed, isSpecial: false }
      }
    }

    try {
      return {
        resolvedPath: fs.realpathSync(logicalPath),
        existed: true,
        isSpecial: false,
      }
    } catch {
      const resolved = resolveDeepestExistingAncestorSync(
        getFsImplementation(),
        logicalPath,
      )
      return {
        resolvedPath: resolved ?? logicalPath,
        existed: true,
        isSpecial: false,
      }
    }
  }

  const resolved = resolveDeepestExistingAncestorSync(
    getFsImplementation(),
    logicalPath,
  )
  return {
    resolvedPath: resolved ?? logicalPath,
    existed: false,
    isSpecial: false,
  }
}

/**
 * Captures the current resolution of a file path. For existing paths this is
 * the canonical target (all symlinks followed). For missing/dangling paths it
 * resolves the deepest existing ancestor so a parent-directory symlink swap is
 * still visible in the expected target path.
 */
export function createFileGuardSnapshot(filePath: string): FileGuardSnapshot {
  const logicalPath = expandPath(filePath)
  if (isUncPath(logicalPath)) {
    return {
      logicalPath,
      resolvedPath: logicalPath,
      existed: false,
      isSpecial: false,
      isUnc: true,
      createdAt: Date.now(),
    }
  }
  const state = getResolvedState(logicalPath)
  return {
    logicalPath,
    resolvedPath: state.resolvedPath,
    existed: state.existed,
    isSpecial: state.isSpecial,
    isUnc: false,
    createdAt: Date.now(),
  }
}

/**
 * In Perforce mode, refuse to overwrite an existing read-only file because it
 * has not been checked out for edit. On POSIX a file with no write bits set is
 * read-only. New files are allowed, and non-POSIX platforms are skipped.
 */
export function assertFileWritableForPerforce(
  filePath: string,
  resolvedPath?: string,
): void {
  if (!isEnvTruthy(process.env.CLAUDE_CODE_PERFORCE_MODE)) {
    return
  }
  if (process.platform === 'win32') {
    return
  }

  const targetPath = resolvedPath ?? createFileGuardSnapshot(filePath).resolvedPath
  let stats: fs.Stats
  try {
    stats = fs.statSync(targetPath)
  } catch (error) {
    const code = errnoCode(error)
    if (code === 'ENOENT' || code === 'ENOTDIR') {
      return
    }
    throw error
  }

  if ((stats.mode & 0o222) === 0) {
    throw new Error(
      `File is read-only — it has not been opened for edit in Perforce. Run \`p4 edit ${filePath}\` to check it out, then retry. Do not chmod the file writable; that bypasses Perforce tracking.`,
    )
  }
}

/**
 * Creates a snapshot from the already-resolved paths returned by
 * getPathsForPermissionCheck. The resolved target is chosen from that set
 * (respecting the same resolution the permission check used), so the runtime
 * open must land on exactly that target.
 */
export function createFileGuardSnapshotFromPermissionPaths(
  logicalFilePath: string,
  pathsToCheck: readonly string[],
): FileGuardSnapshot {
  const logicalPath = expandPath(logicalFilePath)
  if (isUncPath(logicalPath)) {
    return {
      logicalPath,
      resolvedPath: logicalPath,
      existed: false,
      isSpecial: false,
      isUnc: true,
      createdAt: Date.now(),
    }
  }

  const normalizedLogical = normalizeForCompare(logicalPath)
  let candidate: string | undefined
  for (const p of pathsToCheck) {
    if (normalizeForCompare(p) !== normalizedLogical) {
      candidate = p
    }
  }
  const resolvedPath = expandPath(candidate ?? logicalPath)
  const state = getResolvedState(logicalPath)
  const existed = state.existed && samePath(state.resolvedPath, resolvedPath)

  return {
    logicalPath,
    resolvedPath,
    existed,
    isSpecial: state.isSpecial && samePath(resolvedPath, logicalPath),
    isUnc: false,
    createdAt: Date.now(),
  }
}

function snapshotKey(toolName: string, logicalPath: string): string {
  return `${toolName}\0${logicalPath}`
}

function storeSnapshot(key: string, snapshot: FileGuardSnapshot): void {
  if (guardSnapshots.has(key)) {
    guardSnapshots.delete(key)
  }
  guardSnapshots.set(key, snapshot)
  while (guardSnapshots.size > MAX_GUARD_SNAPSHOTS) {
    const oldest = guardSnapshots.keys().next().value
    if (oldest === undefined) break
    guardSnapshots.delete(oldest)
  }
}

/**
 * Records the permission-check-time resolution for the next tool call.
 * Never throws: snapshot capture is defensive and must not break the
 * permission flow itself.
 */
export function recordFileGuardSnapshot(
  toolName: string,
  filePath: string,
  pathsToCheck?: readonly string[],
): void {
  try {
    const expanded = expandPath(filePath)
    const snapshot = pathsToCheck
      ? createFileGuardSnapshotFromPermissionPaths(expanded, pathsToCheck)
      : createFileGuardSnapshot(expanded)
    storeSnapshot(snapshotKey(toolName, snapshot.logicalPath), snapshot)
  } catch {
    // Best effort; the call-time guard still opens with O_NOFOLLOW and
    // verifies the opened fd against the resolved target.
  }
}

/**
 * Returns the snapshot recorded at permission-check time (consuming it), or
 * captures a fresh one when the tool is invoked directly (attachments,
 * internal services, tests).
 */
export function takeFileGuardSnapshot(
  toolName: string,
  filePath: string,
): FileGuardSnapshot {
  const expanded = expandPath(filePath)
  const key = snapshotKey(toolName, expandPath(expanded))
  const recorded = guardSnapshots.get(key)
  if (recorded) {
    guardSnapshots.delete(key)
    return recorded
  }
  return createFileGuardSnapshot(expanded)
}

/**
 * Throws if the logical path now resolves somewhere other than the approved
 * target captured at permission-check time.
 */
export function assertFileGuardSnapshot(snapshot: FileGuardSnapshot): void {
  if (snapshot.isUnc) return
  const current = getResolvedState(snapshot.logicalPath)
  if (!samePath(current.resolvedPath, snapshot.resolvedPath)) {
    throw new FileSymlinkGuardError(
      `Refusing to access "${snapshot.logicalPath}": path resolution changed after permission check (expected "${snapshot.resolvedPath}", got "${current.resolvedPath}"). The target may have been replaced by a symlink.`,
    )
  }
}

function tryReadProcFdTarget(fd: number): string | null {
  if (process.platform !== 'linux') return null
  try {
    return fs.readlinkSync(`/proc/self/fd/${fd}`)
  } catch {
    return null
  }
}

function getProcFdPath(fd: number): string | null {
  if (process.platform !== 'linux') return null
  try {
    if (!fs.existsSync(`/proc/self/fd/${fd}`)) return null
    return `/proc/${process.pid}/fd/${fd}`
  } catch {
    return null
  }
}

function verifyOpenedFd(
  fd: number,
  stats: fs.Stats,
  snapshot: FileGuardSnapshot,
): FileIdentity {
  if (snapshot.isUnc) {
    return { dev: stats.dev, ino: stats.ino }
  }

  let pathStats: fs.Stats
  try {
    pathStats = fs.statSync(snapshot.resolvedPath)
  } catch (error) {
    throw new FileSymlinkGuardError(
      `Refusing to use "${snapshot.logicalPath}": the approved target "${snapshot.resolvedPath}" changed while opening.`,
      { cause: error },
    )
  }

  if (pathStats.dev !== stats.dev || pathStats.ino !== stats.ino) {
    throw new FileSymlinkGuardError(
      `Refusing to use "${snapshot.logicalPath}": opened file does not match the approved target "${snapshot.resolvedPath}".`,
    )
  }

  const procTarget = tryReadProcFdTarget(fd)
  if (procTarget !== null && !samePath(procTarget, snapshot.resolvedPath)) {
    throw new FileSymlinkGuardError(
      `Refusing to use "${snapshot.logicalPath}": opened file resolved to "${procTarget}" instead of the approved target "${snapshot.resolvedPath}". A parent directory or symlink may have been swapped.`,
    )
  }

  return { dev: stats.dev, ino: stats.ino }
}

export type GuardedReadHandle = {
  handle: FileHandle
  snapshot: FileGuardSnapshot
  fd: number
  stats: fs.Stats
  identity: FileIdentity
  readPath: string | null
}

/**
 * Opens the expected target with O_NOFOLLOW (final component), verifies the
 * fstat result against the approved path, and verifies the opened fd's actual
 * canonical path via /proc on Linux.
 */
export async function openGuardedReadHandle(
  snapshot: FileGuardSnapshot,
): Promise<GuardedReadHandle> {
  assertFileGuardSnapshot(snapshot)

  let handle: FileHandle
  try {
    handle = await open(
      snapshot.resolvedPath,
      fs.constants.O_RDONLY | (snapshot.isUnc ? 0 : O_NOFOLLOW),
    )
  } catch (error) {
    if (errnoCode(error) === 'ELOOP') {
      throw new FileSymlinkGuardError(
        `Refusing to open "${snapshot.logicalPath}": the target is a symbolic link or its resolution changed after permission check.`,
        { cause: error },
      )
    }
    throw error
  }

  try {
    const stats = await handle.stat()
    if (!snapshot.existed) {
      throw new FileSymlinkGuardError(
        `Refusing to read "${snapshot.logicalPath}": the path did not exist when permission was checked.`,
      )
    }
    const identity = verifyOpenedFd(handle.fd, stats, snapshot)
    assertFileGuardSnapshot(snapshot)
    return {
      handle,
      snapshot,
      fd: handle.fd,
      stats,
      identity,
      readPath: snapshot.isUnc ? null : getProcFdPath(handle.fd),
    }
  } catch (error) {
    await handle.close().catch(() => {})
    throw error
  }
}

async function readAllHandleBytes(
  handle: FileHandle,
  maxBytes?: number,
): Promise<Buffer> {
  if (maxBytes === undefined) {
    return handle.readFile()
  }
  const { size } = await handle.stat()
  const readSize = Math.min(size, maxBytes)
  const buffer = Buffer.allocUnsafe(readSize)
  let offset = 0
  while (offset < readSize) {
    const { bytesRead } = await handle.read(
      buffer,
      offset,
      readSize - offset,
      offset,
    )
    if (bytesRead === 0) break
    offset += bytesRead
  }
  return offset < readSize ? buffer.subarray(0, offset) : buffer
}

export async function readFileBytesGuarded(
  snapshot: FileGuardSnapshot,
  maxBytes?: number,
): Promise<Buffer> {
  const opened = await openGuardedReadHandle(snapshot)
  try {
    return await readAllHandleBytes(opened.handle, maxBytes)
  } finally {
    await opened.handle.close().catch(() => {})
  }
}

export async function getGuardedFileModificationTimeAsync(
  snapshot: FileGuardSnapshot,
): Promise<number> {
  const opened = await openGuardedReadHandle(snapshot)
  try {
    return Math.floor(opened.stats.mtimeMs)
  } finally {
    await opened.handle.close().catch(() => {})
  }
}

/**
 * Builds a snapshot for a sibling candidate path (macOS screenshot alternate
 * space character) anchored to the approved parent directory. A symlink at the
 * sibling path resolves elsewhere and is rejected by assertFileGuardSnapshot.
 */
export function createSiblingFileGuardSnapshot(
  base: FileGuardSnapshot,
  siblingPath: string,
): FileGuardSnapshot {
  const logicalPath = expandPath(siblingPath)
  if (base.isUnc || isUncPath(logicalPath)) {
    return createFileGuardSnapshot(logicalPath)
  }
  const resolvedPath = join(dirname(base.resolvedPath), basename(logicalPath))
  const entryStats = getEntryStats(logicalPath)
  return {
    logicalPath,
    resolvedPath,
    existed: entryStats !== null && !entryStats.isSymbolicLink(),
    isSpecial: false,
    isUnc: false,
    createdAt: Date.now(),
  }
}

// ---------------------------------------------------------------------------
// Synchronous guarded read/write used by Write/Edit
// ---------------------------------------------------------------------------

export type GuardedReadMetadata = {
  exists: boolean
  content: string
  encoding: BufferEncoding
  lineEndings: LineEndingType
  identity: FileIdentity | null
  mtimeMs: number
}

function readAllFdBufferSync(fd: number): Buffer {
  const chunks: Buffer[] = []
  const chunkSize = 64 * 1024
  let position = 0
  while (true) {
    const chunk = Buffer.allocUnsafe(chunkSize)
    const bytesRead = fs.readSync(fd, chunk, 0, chunkSize, position)
    if (bytesRead === 0) break
    chunks.push(
      bytesRead === chunkSize ? chunk : Buffer.from(chunk.subarray(0, bytesRead)),
    )
    position += bytesRead
  }
  if (chunks.length === 0) return Buffer.alloc(0)
  if (chunks.length === 1) return chunks[0]!
  return Buffer.concat(chunks)
}

/**
 * Guarded replacement for readFileSyncWithMetadata. Reads through an
 * O_NOFOLLOW-opened fd, verifies fstat/proc fd against the approved target,
 * and preserves encoding + line-ending metadata used by Write/Edit.
 */
export function readFileSyncWithMetadataGuarded(
  snapshot: FileGuardSnapshot,
): GuardedReadMetadata {
  assertFileGuardSnapshot(snapshot)

  if (snapshot.isUnc) {
    try {
      const raw = fs.readFileSync(snapshot.logicalPath)
      const encoding: BufferEncoding =
        raw.length >= 2 && raw[0] === 0xff && raw[1] === 0xfe
          ? 'utf16le'
          : 'utf8'
      const rawText = raw.toString(encoding)
      const stats = fs.statSync(snapshot.logicalPath)
      return {
        exists: true,
        content: rawText.replaceAll('\r\n', '\n'),
        encoding,
        lineEndings: detectLineEndingsForString(rawText.slice(0, 4096)),
        identity: { dev: stats.dev, ino: stats.ino },
        mtimeMs: stats.mtimeMs,
      }
    } catch (error) {
      if (errnoCode(error) === 'ENOENT') {
        return {
          exists: false,
          content: '',
          encoding: 'utf8',
          lineEndings: 'LF',
          identity: null,
          mtimeMs: 0,
        }
      }
      throw error
    }
  }

  let fd: number
  try {
    fd = fs.openSync(
      snapshot.resolvedPath,
      fs.constants.O_RDONLY | O_NOFOLLOW,
    )
  } catch (error) {
    const code = errnoCode(error)
    if (code === 'ELOOP') {
      throw new FileSymlinkGuardError(
        `Refusing to open "${snapshot.logicalPath}": the target is a symbolic link or its resolution changed after permission check.`,
        { cause: error },
      )
    }
    if (code === 'EISDIR') {
      throw error
    }
    if (code === 'ENOENT' || code === 'ENOTDIR') {
      if (snapshot.existed) {
        throw new FileSymlinkGuardError(
          `Refusing to access "${snapshot.logicalPath}": the approved file no longer exists.`,
        )
      }
      return {
        exists: false,
        content: '',
        encoding: 'utf8',
        lineEndings: 'LF',
        identity: null,
        mtimeMs: 0,
      }
    }
    throw error
  }

  try {
    const stats = fs.fstatSync(fd)
    if (!snapshot.existed) {
      throw new FileSymlinkGuardError(
        `Refusing to access "${snapshot.logicalPath}": the path did not exist when permission was checked.`,
      )
    }
    const identity = verifyOpenedFd(fd, stats, snapshot)
    const buffer = readAllFdBufferSync(fd)
    const encoding: BufferEncoding =
      buffer.length >= 2 && buffer[0] === 0xff && buffer[1] === 0xfe
        ? 'utf16le'
        : 'utf8'
    const rawText = buffer.toString(encoding)
    return {
      exists: true,
      content: rawText.replaceAll('\r\n', '\n'),
      encoding,
      lineEndings: detectLineEndingsForString(rawText.slice(0, 4096)),
      identity,
      mtimeMs: stats.mtimeMs,
    }
  } finally {
    try {
      fs.closeSync(fd)
    } catch {
      // Ignore close errors; the read result/error is more useful.
    }
  }
}

export type GuardedWriteOptions = {
  /**
   * Identity captured when the existing target was read. When set, the target
   * must still be that same regular file at rename time (read-modify-write
   * protection). When null/undefined, the target must not exist at rename time.
   */
  expectedIdentity?: FileIdentity | null
  mode?: number
}

export type GuardedWriteResult = {
  writtenContent: string
  mtimeMs: number
  identity: FileIdentity
}

function writeAllFdSync(fd: number, buffer: Buffer): void {
  let written = 0
  while (written < buffer.length) {
    const bytesWritten = fs.writeSync(
      fd,
      buffer,
      written,
      buffer.length - written,
    )
    if (bytesWritten <= 0) {
      throw new Error('Failed to write file content')
    }
    written += bytesWritten
  }
}

function anchoredName(parentPath: string, dirFd: number | null, name: string): string {
  return dirFd !== null
    ? join(`/proc/self/fd/${dirFd}`, name)
    : join(parentPath, name)
}

function writeFileContentGuarded(
  snapshot: FileGuardSnapshot,
  content: string,
  encoding: BufferEncoding,
  options: GuardedWriteOptions = {},
): { mtimeMs: number; identity: FileIdentity } {
  assertFileGuardSnapshot(snapshot)

  if (snapshot.isUnc) {
    fs.writeFileSync(snapshot.logicalPath, content, { encoding })
    const stats = fs.statSync(snapshot.logicalPath)
    return {
      mtimeMs: stats.mtimeMs,
      identity: { dev: stats.dev, ino: stats.ino },
    }
  }

  const targetPath = snapshot.resolvedPath
  const parentPath = dirname(targetPath)
  const baseName = basename(targetPath)
  let dirFd: number | null = null
  let tempFd: number | null = null
  let tempPath: string | null = null

  try {
    if (process.platform === 'linux') {
      try {
        dirFd = fs.openSync(
          parentPath,
          fs.constants.O_RDONLY | O_DIRECTORY | O_NOFOLLOW,
        )
      } catch (error) {
        if (errnoCode(error) === 'ELOOP') {
          throw new FileSymlinkGuardError(
            `Refusing to write "${snapshot.logicalPath}": parent directory "${parentPath}" is a symbolic link.`,
            { cause: error },
          )
        }
        throw error
      }
      const dirStats = fs.fstatSync(dirFd)
      if (!dirStats.isDirectory()) {
        throw new FileSymlinkGuardError(
          `Refusing to write "${snapshot.logicalPath}": parent "${parentPath}" is not a directory.`,
        )
      }
      const parentStats = fs.statSync(parentPath)
      const dirProcTarget = tryReadProcFdTarget(dirFd)
      if (
        parentStats.dev !== dirStats.dev ||
        parentStats.ino !== dirStats.ino ||
        (dirProcTarget !== null && !samePath(dirProcTarget, parentPath))
      ) {
        throw new FileSymlinkGuardError(
          `Refusing to write "${snapshot.logicalPath}": parent directory changed after permission check.`,
        )
      }
    } else {
      const parentStats = fs.statSync(parentPath)
      if (!parentStats.isDirectory()) {
        throw new FileSymlinkGuardError(
          `Refusing to write "${snapshot.logicalPath}": parent "${parentPath}" is not a directory.`,
        )
      }
    }

    const targetAnchored = anchoredName(parentPath, dirFd, baseName)
    let currentTarget: fs.Stats | null
    try {
      currentTarget = fs.lstatSync(targetAnchored)
    } catch (error) {
      const code = errnoCode(error)
      if (code === 'ENOENT' || code === 'ENOTDIR') {
        currentTarget = null
      } else {
        throw error
      }
    }

    if (currentTarget?.isSymbolicLink()) {
      throw new FileSymlinkGuardError(
        `Refusing to write "${snapshot.logicalPath}": target has been replaced by a symbolic link.`,
      )
    }

    const expectedIdentity = options.expectedIdentity
    if (expectedIdentity) {
      if (
        !currentTarget ||
        currentTarget.dev !== expectedIdentity.dev ||
        currentTarget.ino !== expectedIdentity.ino
      ) {
        throw new FileSymlinkGuardError(
          `Refusing to write "${snapshot.logicalPath}": file changed or was replaced after it was read.`,
        )
      }
    } else if (currentTarget) {
      throw new FileSymlinkGuardError(
        `Refusing to write "${snapshot.logicalPath}": target appeared or was replaced after permission check.`,
      )
    }

    const tempName = `.${baseName}.tmp.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}`
    tempPath = anchoredName(parentPath, dirFd, tempName)
    tempFd = fs.openSync(
      tempPath,
      fs.constants.O_WRONLY |
        fs.constants.O_CREAT |
        fs.constants.O_EXCL |
        O_NOFOLLOW,
      options.mode ?? 0o666,
    )
    const bytes = Buffer.from(content, encoding)
    writeAllFdSync(tempFd, bytes)
    if (currentTarget) {
      fs.fchmodSync(tempFd, currentTarget.mode & 0o7777)
    }
    fs.fsyncSync(tempFd)
    fs.closeSync(tempFd)
    tempFd = null

    // Re-check the logical symlink chain after writing the temp file and
    // immediately before the atomic replace.
    assertFileGuardSnapshot(snapshot)

    let targetBeforeRename: fs.Stats | null
    try {
      targetBeforeRename = fs.lstatSync(targetAnchored)
    } catch (error) {
      const code = errnoCode(error)
      if (code === 'ENOENT' || code === 'ENOTDIR') {
        targetBeforeRename = null
      } else {
        throw error
      }
    }

    if (targetBeforeRename?.isSymbolicLink()) {
      throw new FileSymlinkGuardError(
        `Refusing to write "${snapshot.logicalPath}": target became a symbolic link before writing.`,
      )
    }
    if (expectedIdentity) {
      if (
        !targetBeforeRename ||
        targetBeforeRename.dev !== expectedIdentity.dev ||
        targetBeforeRename.ino !== expectedIdentity.ino
      ) {
        throw new FileSymlinkGuardError(
          `Refusing to write "${snapshot.logicalPath}": file changed or was replaced while writing.`,
        )
      }
    } else if (targetBeforeRename) {
      throw new FileSymlinkGuardError(
        `Refusing to write "${snapshot.logicalPath}": target appeared before writing.`,
      )
    }

    fs.renameSync(tempPath, targetAnchored)
    tempPath = null

    const newStats = fs.statSync(targetAnchored)
    return {
      mtimeMs: newStats.mtimeMs,
      identity: { dev: newStats.dev, ino: newStats.ino },
    }
  } finally {
    if (tempFd !== null) {
      try {
        fs.closeSync(tempFd)
      } catch {
        // Ignore cleanup errors.
      }
    }
    if (tempPath !== null) {
      try {
        fs.unlinkSync(tempPath)
      } catch {
        // Ignore cleanup errors.
      }
    }
    if (dirFd !== null) {
      try {
        fs.closeSync(dirFd)
      } catch {
        // Ignore cleanup errors.
      }
    }
  }
}

/**
 * Guarded replacement for writeTextContent. Preserves CRLF normalization and
 * the existing atomic temp+rename write behavior while anchoring the write to
 * the approved parent directory on Linux and rejecting symlink swaps.
 */
export function writeTextContentGuarded(
  snapshot: FileGuardSnapshot,
  content: string,
  encoding: BufferEncoding,
  endings: LineEndingType,
  options: GuardedWriteOptions = {},
): GuardedWriteResult {
  let toWrite = content
  if (endings === 'CRLF') {
    toWrite = content.replaceAll('\r\n', '\n').split('\n').join('\r\n')
  }
  const result = writeFileContentGuarded(snapshot, toWrite, encoding, options)
  return {
    writtenContent: toWrite,
    mtimeMs: result.mtimeMs,
    identity: result.identity,
  }
}
