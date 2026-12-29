import { afterAll, afterEach, beforeEach, describe, expect, mock, test } from 'bun:test'
import fs from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

let execCalls: string[] = []
let execImpl: (command: string) => Buffer = command => {
  execCalls.push(command)
  return Buffer.from('')
}

mock.module(
  fileURLToPath(new URL('./execSyncWrapper.js', import.meta.url)),
  () => ({
    execSync_DEPRECATED: (command: string) => execImpl(command),
  }),
)

const instances = (await import('../ink/instances.js')).default
const { editFileInEditor } = await import('./promptEditor.js')
const { getExternalEditor, withWaitFlag } = await import('./editor.js')

let dir: string
let filePath: string
let originalEditor: string | undefined
let originalVisual: string | undefined

function makeInk(record: string[]) {
  return {
    enterAlternateScreen: () => record.push('enterAlternateScreen'),
    exitAlternateScreen: () => record.push('exitAlternateScreen'),
    suspendTerminalModes: () => record.push('suspendTerminalModes'),
    resumeTerminalModes: () => record.push('resumeTerminalModes'),
  } as never
}

function setEditor(editor: string): void {
  process.env.EDITOR = editor
  delete process.env.VISUAL
  getExternalEditor.cache.clear?.()
}

beforeEach(() => {
  execCalls = []
  execImpl = command => {
    execCalls.push(command)
    return Buffer.from('')
  }
  dir = fs.mkdtempSync(join(tmpdir(), 'claudium-prompt-editor-'))
  filePath = join(dir, 'prompt.md')
  fs.writeFileSync(filePath, 'hello')
  originalEditor = process.env.EDITOR
  originalVisual = process.env.VISUAL
})

afterEach(() => {
  instances.delete(process.stdout)
  if (originalEditor === undefined) delete process.env.EDITOR
  else process.env.EDITOR = originalEditor
  if (originalVisual === undefined) delete process.env.VISUAL
  else process.env.VISUAL = originalVisual
  getExternalEditor.cache.clear?.()
  fs.rmSync(dir, { recursive: true, force: true })
})

afterAll(() => {
  mock.restore()
})

describe('withWaitFlag', () => {
  test('adds the wait flag per editor family and preserves user args', () => {
    expect(withWaitFlag('code')).toBe('code -w')
    expect(withWaitFlag('code --new-window')).toBe('code --new-window -w')
    expect(withWaitFlag('cursor')).toBe('cursor -w')
    expect(withWaitFlag('codium')).toBe('codium -w')
    expect(withWaitFlag('Code')).toBe('Code -w')
    expect(withWaitFlag('/usr/bin/code-insiders')).toBe(
      '/usr/bin/code-insiders -w',
    )
    expect(withWaitFlag('subl')).toBe('subl --wait')
    expect(withWaitFlag('subl -n')).toBe('subl -n --wait')
  })

  test('never duplicates an existing wait flag', () => {
    expect(withWaitFlag('code --wait')).toBe('code --wait')
    expect(withWaitFlag('code --wait -n')).toBe('code --wait -n')
    expect(withWaitFlag('code -w')).toBe('code -w')
    expect(withWaitFlag('subl --wait')).toBe('subl --wait')
    expect(withWaitFlag('subl -w')).toBe('subl -w')
  })

  test('leaves terminal editors and unknown editors alone', () => {
    expect(withWaitFlag('vi')).toBe('vi')
    expect(withWaitFlag('nvim')).toBe('nvim')
    expect(withWaitFlag('nano')).toBe('nano')
    expect(withWaitFlag('my-editor')).toBe('my-editor')
  })
})

describe('editFileInEditor', () => {
  test('GUI editor suspends terminal modes and resumes them afterwards', () => {
    setEditor('code')
    const calls: string[] = []
    instances.set(process.stdout, makeInk(calls))

    const result = editFileInEditor(filePath)

    expect(result).toEqual({ content: 'hello' })
    expect(execCalls).toEqual([`code -w "${filePath}"`])
    expect(calls).toEqual(['suspendTerminalModes', 'resumeTerminalModes'])
  })

  test('GUI editor family gets a wait flag even with configured args', () => {
    setEditor('cursor --new-window')
    instances.set(process.stdout, makeInk([]))

    editFileInEditor(filePath)

    expect(execCalls).toEqual([`cursor --new-window -w "${filePath}"`])
  })

  test('subl gets --wait', () => {
    setEditor('subl')
    instances.set(process.stdout, makeInk([]))

    editFileInEditor(filePath)

    expect(execCalls).toEqual([`subl --wait "${filePath}"`])
  })

  test('existing wait flag is not duplicated', () => {
    setEditor('code --wait')
    instances.set(process.stdout, makeInk([]))

    editFileInEditor(filePath)

    expect(execCalls).toEqual([`code --wait "${filePath}"`])
  })

  test('resumes terminal modes even when the editor exits non-zero', () => {
    setEditor('code')
    const calls: string[] = []
    instances.set(process.stdout, makeInk(calls))
    execImpl = () => {
      throw Object.assign(new Error('exit'), { status: 2 })
    }

    const result = editFileInEditor(filePath)

    expect(result.content).toBeNull()
    expect(result.error).toContain('exited with code 2')
    expect(calls).toEqual(['suspendTerminalModes', 'resumeTerminalModes'])
  })

  test('terminal editor uses the alternate-screen handoff', () => {
    setEditor('vi')
    const calls: string[] = []
    instances.set(process.stdout, makeInk(calls))

    const result = editFileInEditor(filePath)

    expect(result).toEqual({ content: 'hello' })
    expect(execCalls).toEqual([`vi "${filePath}"`])
    expect(calls).toEqual(['enterAlternateScreen', 'exitAlternateScreen'])
  })
})
