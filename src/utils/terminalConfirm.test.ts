import { describe, expect, test } from 'bun:test'
import { PassThrough } from 'node:stream'
import { confirmOnTerminal } from './terminalConfirm.js'

async function answer(text: string) {
  const input = new PassThrough()
  const output = new PassThrough()
  let prompt = ''
  output.on('data', chunk => {
    prompt += chunk.toString()
  })
  const pending = confirmOnTerminal('Delete session? [y/N] ', { input, output })
  await new Promise<void>(resolve => setImmediate(resolve))
  input.end(text)
  return { confirmed: await pending, prompt }
}

describe('confirmOnTerminal', () => {
  test('confirms only on y or yes, in any case', async () => {
    for (const text of ['y\n', 'Y\n', 'yes\n', 'YES\n', ' y \n']) {
      expect((await answer(text)).confirmed).toBe(true)
    }
  })

  test('declines on anything else, including an empty answer', async () => {
    for (const text of ['n\n', 'no\n', '\n', 'maybe\n', 'yy\n']) {
      expect((await answer(text)).confirmed).toBe(false)
    }
  })

  test('declines instead of hanging when the input closes', async () => {
    const input = new PassThrough()
    const output = new PassThrough()
    const pending = confirmOnTerminal('Delete session? [y/N] ', { input, output })
    input.end()
    expect(await pending).toBe(false)
  })

  test('writes the question to the given output', async () => {
    const { prompt } = await answer('n\n')
    expect(prompt).toContain('Delete session? [y/N] ')
  })
})
