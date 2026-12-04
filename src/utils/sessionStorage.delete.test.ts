import { afterEach, beforeEach, expect, test } from 'bun:test'
import { randomUUID } from 'node:crypto'
import { lstat, mkdir, mkdtemp, readFile, rename, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { getOriginalCwd, setOriginalCwd } from '../bootstrap/state.js'
import { getPlatform } from './platform.js'
import { deleteSessionTranscript, getProjectDir } from './sessionStorage.js'

const originalCwd = getOriginalCwd()
const originalConfig = process.env.CLAUDE_CONFIG_DIR
const id = randomUUID()
let root: string
let project: string
let transcript: string

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'claudium-delete-session-'))
  process.env.CLAUDE_CONFIG_DIR = root
  setOriginalCwd(join(root, 'workspace'))
  project = getProjectDir(getOriginalCwd())
  await mkdir(project, { recursive: true })
  transcript = join(project, `${id}.jsonl`)
  await writeFile(transcript, 'conversation')
})

afterEach(async () => {
  setOriginalCwd(originalCwd)
  if (originalConfig === undefined) delete process.env.CLAUDE_CONFIG_DIR
  else process.env.CLAUDE_CONFIG_DIR = originalConfig
  await rm(root, { recursive: true, force: true })
})

test('deletes only the current project transcript, preserving attachments and other sessions', async () => {
  const otherProject = getProjectDir(join(root, 'other'))
  const sameIdElsewhere = join(otherProject, `${id}.jsonl`)
  const neighbor = join(project, `${randomUUID()}.jsonl`)
  const attachments = join(project, id, 'tool-results')
  const savedResult = join(attachments, 'result.txt')
  await mkdir(otherProject)
  await mkdir(attachments, { recursive: true })
  await writeFile(sameIdElsewhere, 'other project')
  await writeFile(neighbor, 'other session')
  await writeFile(savedResult, 'shared with a fork')

  await deleteSessionTranscript(id)
  await expect(lstat(transcript)).rejects.toMatchObject({ code: 'ENOENT' })
  await expect(deleteSessionTranscript(id)).rejects.toThrow('in this project')
  expect(await readFile(sameIdElsewhere, 'utf8')).toBe('other project')
  expect(await readFile(neighbor, 'utf8')).toBe('other session')
  expect(await readFile(savedResult, 'utf8')).toBe('shared with a fork')
})

test('accepts neither paths nor titles in place of a UUID', async () => {
  for (const arg of [transcript, `../${id}`, 'my session']) {
    await expect(deleteSessionTranscript(arg)).rejects.toThrow('valid session UUID')
  }
  expect(await readFile(transcript, 'utf8')).toBe('conversation')
})

test('refuses a live owner regardless of UUID casing, but ignores an exited owner', async () => {
  const sessions = join(root, 'sessions')
  await mkdir(sessions)
  const live = join(sessions, `${process.pid}.json`)
  await writeFile(live, JSON.stringify({ sessionId: id.toUpperCase(), cwd: getOriginalCwd() }))
  await expect(deleteSessionTranscript(id)).rejects.toThrow('is in use')
  expect(await readFile(transcript, 'utf8')).toBe('conversation')

  const child = Bun.spawn([process.execPath, '-e', ''], { stdout: 'ignore', stderr: 'ignore' })
  await child.exited
  await rename(live, join(sessions, `${child.pid}.json`))
  await deleteSessionTranscript(id)
  await expect(lstat(transcript)).rejects.toMatchObject({ code: 'ENOENT' })
})

function damagedRegistration(sessionId: string, cwd: string): string {
  return JSON.stringify({ sessionId, cwd }).slice(0, -1) + ',"kind":\0\0'
}

test('a NUL-damaged registration neither blocks unrelated deletions nor hides a live owner', async () => {
  const sessions = join(root, 'sessions')
  await mkdir(sessions)
  const registration = join(sessions, `${process.pid}.json`)
  await writeFile(registration, damagedRegistration(id.toUpperCase(), '/work'))
  await expect(deleteSessionTranscript(id)).rejects.toThrow('is in use')
  expect(await readFile(transcript, 'utf8')).toBe('conversation')

  const other = damagedRegistration(randomUUID(), '/work')
  await writeFile(registration, other)
  await deleteSessionTranscript(id)
  await expect(lstat(transcript)).rejects.toMatchObject({ code: 'ENOENT' })
  expect(await readFile(registration, 'utf8')).toBe(other)
})

test.skipIf(getPlatform() !== 'wsl')('an absent WSL PID can still be a Windows owner after a torn write', async () => {
  const sessions = join(root, 'sessions')
  await mkdir(sessions)
  const child = Bun.spawn([process.execPath, '-e', ''], { stdout: 'ignore', stderr: 'ignore' })
  await child.exited
  const registration = join(sessions, `${child.pid}.json`)
  await writeFile(registration, damagedRegistration(id, 'C:\\work'))
  await expect(deleteSessionTranscript(id)).rejects.toThrow('is in use')
  expect(await readFile(transcript, 'utf8')).toBe('conversation')

  await writeFile(registration, damagedRegistration(id, '/work'))
  await deleteSessionTranscript(id)
  await expect(lstat(transcript)).rejects.toMatchObject({ code: 'ENOENT' })
})

test('keeps the transcript if a live process has not published a readable session ID', async () => {
  const sessions = join(root, 'sessions')
  await mkdir(sessions)
  await writeFile(join(sessions, `${process.pid}.json`), '')
  await expect(deleteSessionTranscript(id)).rejects.toThrow(`PID ${process.pid}`)
  expect(await readFile(transcript, 'utf8')).toBe('conversation')
})

test.skipIf(process.platform === 'win32')('does not unlink a symlink or delete through a linked project', async () => {
  const target = join(root, 'outside.jsonl')
  await rename(transcript, target)
  await symlink(target, transcript)
  await expect(deleteSessionTranscript(id)).rejects.toThrow('linked or non-regular')
  expect((await lstat(transcript)).isSymbolicLink()).toBe(true)
  expect(await readFile(target, 'utf8')).toBe('conversation')

  const otherProject = join(root, 'other-project')
  await mkdir(otherProject)
  await writeFile(join(otherProject, `${id}.jsonl`), 'other project')
  await rename(project, join(root, 'original-project'))
  await symlink(otherProject, project, 'dir')
  await expect(deleteSessionTranscript(id)).rejects.toThrow('linked or non-regular')
  expect(await readFile(join(otherProject, `${id}.jsonl`), 'utf8')).toBe('other project')
})
