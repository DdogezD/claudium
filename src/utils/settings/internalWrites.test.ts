import { afterEach, beforeEach, expect, spyOn, test } from 'bun:test'
import fs from 'node:fs'
import { tmpdir } from 'node:os'
import { join, sep } from 'node:path'
import {
  clearInternalWrites,
  consumeInternalWrite,
  markInternalWrite,
} from './internalWrites.js'

const ownText = '{"model":"a"}\n'
const windowMs = 5000
let dir: string
let path: string

beforeEach(() => {
  dir = fs.mkdtempSync(join(tmpdir(), 'claudium-internal-writes-'))
  path = join(dir, 'settings.json')
  fs.writeFileSync(path, ownText)
  markInternalWrite(path, ownText)
})

afterEach(() => {
  clearInternalWrites()
  fs.rmSync(dir, { recursive: true, force: true })
})

test('suppresses a matching chokidar echo only once', () => {
  const eventPath = path.split(sep).join('/')
  expect(consumeInternalWrite(eventPath, windowMs)).toBe(true)
  expect(consumeInternalWrite(eventPath, windowMs)).toBe(false)
})

test.each(['{"model":"b"}\n', ownText.trimEnd()])(
  'passes through a coalesced external write (%j) and consumes the old mark',
  externalText => {
    fs.writeFileSync(path, externalText)
    expect(consumeInternalWrite(path, windowMs)).toBe(false)

    fs.writeFileSync(path, ownText)
    expect(consumeInternalWrite(path, windowMs)).toBe(false)
  },
)

test.each(['missing', 'a directory'])(
  'passes through the event if the path is %s',
  state => {
    fs.unlinkSync(path)
    if (state === 'a directory') fs.mkdirSync(path)
    expect(consumeInternalWrite(path, windowMs)).toBe(false)
  },
)

test('does not read the file for an expired or absent mark', () => {
  using read = spyOn(fs, 'readFileSync')
  expect(consumeInternalWrite(path, 0)).toBe(false)
  expect(consumeInternalWrite(path, windowMs)).toBe(false)
  expect(read).not.toHaveBeenCalled()
})
