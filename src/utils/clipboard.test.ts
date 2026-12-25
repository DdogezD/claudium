import { describe, expect, test } from 'bun:test'
import { interpretClipboardLine } from './clipboard.js'

// The Windows/WSL clipboard worker speaks three reply kinds: "H<hex>" (text),
// "N" (clipboard empty), "E" (could not open the clipboard — transient
// OpenClipboard failure right after a copy). E must NOT look like an empty
// clipboard, or the paste is silently dropped instead of retried/fallen back.
describe('interpretClipboardLine', () => {
  test('decodes hex UTF-16 text', () => {
    const text = 'hi 世界'
    const hex = [...text]
      .map(c => c.charCodeAt(0).toString(16).padStart(4, '0'))
      .join('')
    expect(interpretClipboardLine(`H${hex}`)).toEqual({
      ok: true,
      text,
    })
  })

  test('treats N as an empty clipboard', () => {
    expect(interpretClipboardLine('N')).toEqual({ ok: true, text: null })
  })

  test('treats E as a failed read, not an empty clipboard', () => {
    expect(interpretClipboardLine('E')).toEqual({ ok: false })
  })
})
