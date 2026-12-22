import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import fs from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join, normalize, resolve } from 'node:path'
import { getOriginalCwd, setOriginalCwd } from '../../bootstrap/state.js'
import { clearSystemPromptSections } from '../../constants/systemPromptSections.js'
import { getCwd } from '../../utils/cwd.js'
import { setCwd } from '../../utils/Shell.js'
import {
  call,
  changeSessionWorkingDirectory,
  resolveCdTarget,
} from './cd.js'
import cdCommand from './index.js'

let root: string
const originalProcessCwd = process.cwd()
const originalCwd = getCwd()
const originalOrigCwd = getOriginalCwd()

beforeEach(() => {
  root = fs.mkdtempSync(join(tmpdir(), 'claudium-cd-test-'))
})

afterEach(() => {
  process.chdir(originalProcessCwd)
  setCwd(originalProcessCwd)
  setOriginalCwd(originalOrigCwd)
  clearSystemPromptSections()
  fs.rmSync(root, { recursive: true, force: true })
})

describe('command definition', () => {
  test('declares name, description, argumentHint and local-jsx type', () => {
    expect(cdCommand.name).toBe('cd')
    expect(cdCommand.type).toBe('local-jsx')
    expect(cdCommand.description).toBe('Move this session to a new working directory')
    expect(cdCommand.argumentHint).toBe('<path>')
  })
})

describe('resolveCdTarget', () => {
  test('resolves relative paths against the provided cwd', () => {
    expect(resolveCdTarget('./sub', '/base/dir')).toBe(
      normalize(resolve('/base/dir', './sub')),
    )
    expect(resolveCdTarget('sub', '/base/dir')).toBe(
      normalize(resolve('/base/dir', 'sub')),
    )
  })

  test('expands ~ and ~/sub to the home directory', () => {
    expect(resolveCdTarget('~')).toBe(normalize(homedir()))
    expect(resolveCdTarget('~/projects')).toBe(
      normalize(join(homedir(), 'projects')),
    )
  })
})

describe('changeSessionWorkingDirectory', () => {
  test('switches to an existing directory and stores its realpath', () => {
    const target = join(root, 'target')
    fs.mkdirSync(target)
    process.chdir(root)
    setCwd(root)

    const result = changeSessionWorkingDirectory(target)

    expect(result).toEqual({ ok: true, cwd: fs.realpathSync(target) })
    expect(getCwd()).toBe(fs.realpathSync(target))
    expect(getOriginalCwd()).toBe(fs.realpathSync(target))
    expect(process.cwd()).toBe(fs.realpathSync(target))
  })

  test('resolves relative paths against the current session cwd', () => {
    const start = join(root, 'start')
    const nested = join(start, 'nested')
    fs.mkdirSync(nested, { recursive: true })
    process.chdir(start)
    setCwd(start)

    const result = changeSessionWorkingDirectory('./nested')

    expect(result).toEqual({ ok: true, cwd: fs.realpathSync(nested) })
    expect(getCwd()).toBe(fs.realpathSync(nested))
  })

  test('resolves symlinks through setCwd realpath', () => {
    const real = join(root, 'real')
    const link = join(root, 'link')
    fs.mkdirSync(real)
    fs.symlinkSync(real, link)
    process.chdir(root)
    setCwd(root)

    const result = changeSessionWorkingDirectory(link)

    expect(result).toEqual({ ok: true, cwd: fs.realpathSync(real) })
    expect(getCwd()).toBe(fs.realpathSync(real))
  })

  test('rejects missing paths without changing cwd', () => {
    process.chdir(root)
    setCwd(root)
    const before = getCwd()

    const result = changeSessionWorkingDirectory(join(root, 'missing'))

    expect(result.ok).toBe(false)
    if (result.ok === false) {
      expect(result.error).toContain('does not exist')
    }
    expect(getCwd()).toBe(before)
    expect(getOriginalCwd()).toBe(originalOrigCwd)
    expect(process.cwd()).toBe(root)
  })

  test('rejects files that are not directories without changing cwd', () => {
    const file = join(root, 'file.txt')
    fs.writeFileSync(file, 'x')
    process.chdir(root)
    setCwd(root)
    const before = getCwd()

    const result = changeSessionWorkingDirectory(file)

    expect(result.ok).toBe(false)
    if (result.ok === false) {
      expect(result.error).toContain('not a directory')
    }
    expect(getCwd()).toBe(before)
    expect(process.cwd()).toBe(root)
  })

  test('rejects empty input without changing cwd', () => {
    process.chdir(root)
    setCwd(root)

    const result = changeSessionWorkingDirectory('   ')

    expect(result.ok).toBe(false)
    if (result.ok === false) {
      expect(result.error).toContain('Usage: /cd <path>')
    }
    expect(getCwd()).toBe(root)
  })
})

describe('call', () => {
  test('reports the current directory and usage when no args are given', async () => {
    const messages: Array<{ result?: string; display?: string }> = []
    const onDone = (result?: string, options?: { display?: string }) => {
      messages.push({ result, display: options?.display })
    }

    const jsx = await call(onDone as never, {} as never, '')

    expect(jsx).toBeNull()
    expect(messages).toHaveLength(1)
    expect(messages[0]!.display).toBe('system')
    expect(messages[0]!.result).toContain('Current working directory:')
    expect(messages[0]!.result).toContain('Usage: /cd <path>')
  })

  test('reports success after moving the session', async () => {
    const target = join(root, 'next')
    fs.mkdirSync(target)
    process.chdir(root)
    setCwd(root)
    const messages: Array<{ result?: string; display?: string }> = []

    const jsx = await call(
      ((result?: string, options?: { display?: string }) => {
        messages.push({ result, display: options?.display })
      }) as never,
      {} as never,
      target,
    )

    expect(jsx).toBeNull()
    expect(messages).toEqual([
      {
        result: `Session moved to ${fs.realpathSync(target)}`,
        display: 'system',
      },
    ])
    expect(getCwd()).toBe(fs.realpathSync(target))
  })

  test('reports an error and keeps cwd unchanged for an invalid path', async () => {
    process.chdir(root)
    setCwd(root)
    const messages: Array<{ result?: string; display?: string }> = []

    const jsx = await call(
      ((result?: string, options?: { display?: string }) => {
        messages.push({ result, display: options?.display })
      }) as never,
      {} as never,
      join(root, 'nope'),
    )

    expect(jsx).toBeNull()
    expect(messages).toHaveLength(1)
    expect(messages[0]!.display).toBe('system')
    expect(messages[0]!.result).toContain('does not exist')
    expect(getCwd()).toBe(root)
  })
})
