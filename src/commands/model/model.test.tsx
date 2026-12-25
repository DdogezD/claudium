import { expect, spyOn, test } from 'bun:test'
import { PassThrough } from 'node:stream'
import { AlternateScreen } from '../../ink/components/AlternateScreen.js'
import { FullscreenLayout } from '../../components/FullscreenLayout.js'
import { renderSync } from '../../ink/root.js'
import { AppStoreContext, getDefaultAppState } from '../../state/AppState.js'
import { createStore } from '../../state/store.js'
import * as validation from '../../utils/model/validateModel.js'
import * as profiles from '../../utils/model/modelProfiles.js'
import { call } from './model.js'

;(globalThis as { MACRO?: unknown }).MACRO ??= {
  VERSION: '0.0.0-test', BUILD_TIME: 'test', PACKAGE_URL: 'test',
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
    stdin.write('\x1b')
    await Bun.sleep(150)
    expect(validate.mock.calls[0]?.[1]?.aborted).toBe(true)
    pending.resolve({ valid: true })
    await Bun.sleep(20)
    expect(results).toEqual(['Model switch cancelled.'])
    expect(save).not.toHaveBeenCalled()
  } finally {
    app.unmount()
    save.mockRestore()
    validate.mockRestore()
  }
})
