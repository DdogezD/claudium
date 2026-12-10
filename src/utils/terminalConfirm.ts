import { createInterface } from 'node:readline'

export type ConfirmStreams = {
  input: NodeJS.ReadableStream
  output: NodeJS.WritableStream
}

/**
 * Ask a yes/no question on the terminal. Only `y` or `yes` confirms; an empty
 * answer, anything else, Ctrl+C, or a closed input declines.
 */
export async function confirmOnTerminal(
  question: string,
  streams: ConfirmStreams = { input: process.stdin, output: process.stdout },
): Promise<boolean> {
  const rl = createInterface({ input: streams.input, output: streams.output })
  try {
    return await new Promise<boolean>(resolve => {
      let answered = false
      const settle = (confirmed: boolean) => {
        if (answered) return
        answered = true
        resolve(confirmed)
      }
      rl.once('SIGINT', () => settle(false))
      rl.once('close', () => settle(false))
      rl.question(question, answer => settle(/^y(es)?$/i.test(answer.trim())))
    })
  } finally {
    rl.close()
  }
}
