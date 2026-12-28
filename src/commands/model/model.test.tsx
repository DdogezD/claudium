import { expect, spyOn, test } from 'bun:test'
import { PassThrough } from 'node:stream'
import { AlternateScreen } from '../../ink/components/AlternateScreen.js'
import { FullscreenLayout } from '../../components/FullscreenLayout.js'
import instances from '../../ink/instances.js'
import { renderSync } from '../../ink/root.js'
import { AppStoreContext, getDefaultAppState } from '../../state/AppState.js'
import { createStore } from '../../state/store.js'
import * as validation from '../../utils/model/validateModel.js'
import * as profiles from '../../utils/model/modelProfiles.js'
import { call } from './model.js'

;(globalThis as { MACRO?: unknown }).MACRO ??= {
  VERSION: '0.0.0-test', BUILD_TIME: 'test', PACKAGE_URL: 'test',
}

type InkLike = {
  frontFrame: {
    screen: {
      width: number
      height: number
      cells: Int32Array
      charPool: { get(id: number): string }
    }
  }
}

function screenLines(ink: InkLike): string[] {
  const s = ink.frontFrame.screen
  const lines: string[] = []
  for (let y = 0; y < s.height; y++) {
    let line = ''
    for (let x = 0; x < s.width; x++) {
      line += s.charPool.get(s.cells[(y * s.width + x) * 2]!)
    }
    lines.push(line.trimEnd())
  }
  return lines
}

test.each(['inline', 'fullscreen'])('%s: Esc cancels validation and ignores late success', async mode => {
  const stdin = Object.assign(new PassThrough(), {
    isTTY: true, isRaw: false, setRawMode() {}, ref() {}, unref() {},
  }) as unknown as NodeJS.ReadStream
  const stdout = Object.assign(new PassThrough(), {
    columns: 90, rows: 24, isTTY: true,
  }) as unknown as NodeJS.WriteStream
  let output = ''
  stdout.on('data', chunk => { output += chunk })
  const results: (string | undefined)[] = []
  const store = createStore(getDefaultAppState())
  const node = await call(result => { results.push(result) }, {} as never, 'test-pending')
  const pending = Promise.withResolvers<{ valid: boolean }>()
  const validate = spyOn(validation, 'validateModel').mockReturnValue(pending.promise)
  const save = spyOn(profiles, 'saveModelProfiles').mockImplementation(() => {
    throw new Error('Unexpected profile write')
  })
  const previousNoFlicker = process.env.CLAUDE_CODE_NO_FLICKER
  if (mode === 'fullscreen') process.env.CLAUDE_CODE_NO_FLICKER = '1'
  const app = renderSync(
    <AppStoreContext.Provider value={store}>
      {mode === 'fullscreen' ? (
        <AlternateScreen mouseTracking>
          <FullscreenLayout scrollable={null} bottom={null} modal={node} />
        </AlternateScreen>
      ) : node}
    </AppStoreContext.Provider>,
    { stdin, stdout, patchConsole: false, exitOnCtrlC: false },
  )
  try {
    await Bun.sleep(150)
    expect(output).toContain('Validating')
    expect(output).toContain('test-pending')
    expect(output).toContain('cancel')
    const ink = instances.get(stdout) as unknown as InkLike
    const lines = screenLines(ink)
    const row = lines.findIndex(line => line.includes('Validating'))
    expect(row).toBeGreaterThan(0)
    expect(row).toBeLessThan(lines.length - 1)
    expect(lines[row - 1]).toBe('')
    expect(lines[row + 1]).toBe('')
    if (mode === 'fullscreen') {
      const dividerRow = lines.findIndex(line => line.includes('▔'))
      expect(dividerRow).toBeGreaterThanOrEqual(0)
      expect(row).toBeGreaterThan(dividerRow + 1)
    }
    stdin.write('\x1b')
    await Bun.sleep(150)
    expect(validate.mock.calls[0]?.[1]?.aborted).toBe(true)
    pending.resolve({ valid: true })
    await Bun.sleep(20)
    expect(results).toEqual(['Model switch cancelled.'])
    expect(save).not.toHaveBeenCalled()
  } finally {
    app.unmount()
    if (previousNoFlicker === undefined) {
      delete process.env.CLAUDE_CODE_NO_FLICKER
    } else {
      process.env.CLAUDE_CODE_NO_FLICKER = previousNoFlicker
    }
    save.mockRestore()
    validate.mockRestore()
  }
})

test('non-TTY stdin does not crash validation (skips raw mode)', async () => {
  const stdout = Object.assign(new PassThrough(), {
    columns: 90, rows: 24, isTTY: false,
  }) as unknown as NodeJS.WriteStream
  const results: (string | undefined)[] = []
  const store = createStore(getDefaultAppState())
  const node = await call(result => { results.push(result) }, {} as never, 'test-pending')
  const pending = Promise.withResolvers<{ valid: boolean }>()
  const validate = spyOn(validation, 'validateModel').mockReturnValue(pending.promise)
  const save = spyOn(profiles, 'saveModelProfiles').mockReturnValue({ error: null })
  const app = renderSync(
    <AppStoreContext.Provider value={store}>{node}</AppStoreContext.Provider>,
    { stdout, patchConsole: false, exitOnCtrlC: false },
  )
  try {
    await Bun.sleep(100)
    pending.resolve({ valid: true })
    await Bun.sleep(100)
    expect(results).toHaveLength(1)
    expect(results[0]).toContain('Set model to ')
    expect(save).toHaveBeenCalledTimes(1)
  } finally {
    app.unmount()
    save.mockRestore()
    validate.mockRestore()
  }
})
