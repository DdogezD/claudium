import { afterEach, describe, expect, mock, spyOn, test } from 'bun:test'
import { Writable } from 'node:stream'
import Box from '../ink/components/Box.js'
import { renderSync, type Instance } from '../ink/root.js'
import { AppStoreContext, getDefaultAppState } from '../state/AppState.js'
import { createStore } from '../state/store.js'
import type { HistoryEntry, PastedContent } from '../utils/config.js'
import * as historyModule from '../history.js'
import {
  resetClearedDraftForTesting,
  useArrowKeyHistory,
  type HistoryMode,
} from './useArrowKeyHistory.js'

type HarnessProps = {
  input: string
  pastedContents: Record<number, PastedContent>
  mode: HistoryMode
  onSetInput: (
    value: string,
    mode: HistoryMode,
    pastedContents: Record<number, PastedContent>,
  ) => void
  setCursorOffset?: (offset: number) => void
}

type HookApi = ReturnType<typeof useArrowKeyHistory>

function makeStdout(): NodeJS.WriteStream {
  const stdout = new Writable({
    write(_chunk, _encoding, done) {
      done()
    },
  }) as NodeJS.WriteStream
  stdout.columns = 80
  stdout.rows = 24
  stdout.isTTY = true
  return stdout
}

function Harness(props: HarnessProps) {
  const api = useArrowKeyHistory(
    props.onSetInput,
    props.input,
    props.pastedContents,
    props.setCursorOffset,
    props.mode,
  )
  capturedApi = api
  return <Box />
}

let capturedApi: HookApi | undefined
let renderedApp: Instance | undefined

function mount(props: HarnessProps): Instance {
  const store = createStore(getDefaultAppState())
  const app = renderSync(
    <AppStoreContext.Provider value={store}>
      <Harness {...props} />
    </AppStoreContext.Provider>,
    {
      stdout: makeStdout(),
      patchConsole: false,
      exitOnCtrlC: false,
    },
  )
  renderedApp = app
  return app
}

function rerender(app: Instance, props: HarnessProps): void {
  const store = createStore(getDefaultAppState())
  app.rerender(
    <AppStoreContext.Provider value={store}>
      <Harness {...props} />
    </AppStoreContext.Provider>,
  )
}

function unmount(app: Instance): void {
  app.unmount()
  if (renderedApp === app) renderedApp = undefined
}

afterEach(() => {
  if (renderedApp) {
    renderedApp.unmount()
    renderedApp = undefined
  }
  resetClearedDraftForTesting()
  mock.restore()
})

const pastedText: PastedContent = {
  id: 1,
  type: 'text',
  content: 'pasted text content',
}
const pastedImage: PastedContent = {
  id: 2,
  type: 'image',
  content: 'base64-image-data',
  mediaType: 'image/png',
  filename: 'screenshot.png',
}

describe('Ctrl+C draft recovery', () => {
  test('Up on empty prompt restores text, mode and pasted contents', () => {
    const onSetInput = mock(() => {})
    const setCursorOffset = mock(() => {})
    const props: HarnessProps = {
      input: 'draft with [Pasted text #1] and [Image #2]',
      pastedContents: { 1: pastedText, 2: pastedImage },
      mode: 'prompt',
      onSetInput,
      setCursorOffset,
    }
    const app = mount(props)
    expect(capturedApi).toBeDefined()
    capturedApi!.rememberClearedDraft({
      display: props.input,
      mode: props.mode,
      pastedContents: props.pastedContents,
    })

    const emptyProps = {
      ...props,
      input: '',
      pastedContents: {},
      onSetInput: mock(() => {}),
      setCursorOffset: mock(() => {}),
    }
    rerender(app, emptyProps)
    capturedApi!.onHistoryUp()

    expect(emptyProps.onSetInput).toHaveBeenCalledTimes(1)
    expect(emptyProps.onSetInput).toHaveBeenCalledWith(
      props.input,
      'prompt',
      { 1: pastedText, 2: pastedImage },
    )
    expect(emptyProps.setCursorOffset).toHaveBeenCalledWith(props.input.length)
  })

  test('draft survives resetHistory (Ctrl+C / submit / slash command)', () => {
    const onSetInput = mock(() => {})
    const props: HarnessProps = {
      input: 'keep me',
      pastedContents: { 1: pastedText },
      mode: 'prompt',
      onSetInput,
    }
    const app = mount(props)
    capturedApi!.rememberClearedDraft({
      display: props.input,
      mode: props.mode,
      pastedContents: props.pastedContents,
    })
    capturedApi!.resetHistory()

    const emptyProps = {
      ...props,
      input: '',
      pastedContents: {},
      onSetInput: mock(() => {}),
    }
    rerender(app, emptyProps)
    capturedApi!.onHistoryUp()

    expect(emptyProps.onSetInput).toHaveBeenCalledWith('keep me', 'prompt', {
      1: pastedText,
    })
  })

  test('draft survives PromptInput unmount and remount', () => {
    const firstSetInput = mock(() => {})
    const first = mount({
      input: 'from before slash command',
      pastedContents: { 2: pastedImage },
      mode: 'prompt',
      onSetInput: firstSetInput,
    })
    capturedApi!.rememberClearedDraft({
      display: 'from before slash command',
      mode: 'prompt',
      pastedContents: { 2: pastedImage },
    })
    unmount(first)

    const onSetInput = mock(() => {})
    mount({
      input: '',
      pastedContents: {},
      mode: 'prompt',
      onSetInput,
    })
    capturedApi!.onHistoryUp()

    expect(onSetInput).toHaveBeenCalledWith(
      'from before slash command',
      'prompt',
      { 2: pastedImage },
    )
  })

  test('restores bash mode with the draft', () => {
    const props: HarnessProps = {
      input: 'ls -la',
      pastedContents: {},
      mode: 'bash',
      onSetInput: mock(() => {}),
    }
    const app = mount(props)
    capturedApi!.rememberClearedDraft({
      display: 'ls -la',
      mode: 'bash',
      pastedContents: {},
    })

    const emptyProps = {
      ...props,
      input: '',
      pastedContents: {},
      onSetInput: mock(() => {}),
    }
    rerender(app, emptyProps)
    capturedApi!.onHistoryUp()

    expect(emptyProps.onSetInput).toHaveBeenCalledWith('ls -la', 'bash', {})
  })

  test('draft is consumed after one restore', () => {
    const props: HarnessProps = {
      input: 'single use',
      pastedContents: {},
      mode: 'prompt',
      onSetInput: mock(() => {}),
    }
    const app = mount(props)
    capturedApi!.rememberClearedDraft({
      display: 'single use',
      mode: 'prompt',
      pastedContents: {},
    })
    const restoreProps = {
      ...props,
      input: '',
      pastedContents: {},
      onSetInput: mock(() => {}),
    }
    rerender(app, restoreProps)
    capturedApi!.onHistoryUp()
    expect(restoreProps.onSetInput).toHaveBeenCalledTimes(1)

    // Simulate clearing again without remembering a new draft; no history.
    spyOn(historyModule, 'getHistory').mockImplementation(async function* () {
      // empty history
    })
    const emptyProps = {
      ...props,
      input: '',
      pastedContents: {},
      onSetInput: mock(() => {}),
    }
    rerender(app, emptyProps)
    capturedApi!.onHistoryUp()
    expect(emptyProps.onSetInput).not.toHaveBeenCalled()
  })
})

describe('history navigation remains intact', () => {
  test('Up navigates history and Down restores the typed draft', async () => {
    const entries: HistoryEntry[] = [
      { display: 'latest', pastedContents: {} },
      { display: 'older', pastedContents: {} },
    ]
    spyOn(historyModule, 'getHistory').mockImplementation(async function* () {
      for (const entry of entries) yield entry
    })

    const props: HarnessProps = {
      input: 'typed draft',
      pastedContents: {},
      mode: 'prompt',
      onSetInput: mock(() => {}),
      setCursorOffset: mock(() => {}),
    }
    const app = mount(props)
    capturedApi!.onHistoryUp()
    await new Promise(resolve => setTimeout(resolve, 0))

    expect(props.onSetInput).toHaveBeenLastCalledWith('latest', 'prompt', {})
    expect(props.setCursorOffset).toHaveBeenLastCalledWith(0)

    // A second Up uses the cache and moves to the older entry.
    const secondProps = {
      ...props,
      input: 'latest',
      onSetInput: mock(() => {}),
      setCursorOffset: mock(() => {}),
    }
    rerender(app, secondProps)
    capturedApi!.onHistoryUp()
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(secondProps.onSetInput).toHaveBeenLastCalledWith(
      'older',
      'prompt',
      {},
    )

    // Down returns to the newer entry, then restores the original draft.
    const downOneProps = {
      ...secondProps,
      input: 'older',
      onSetInput: mock(() => {}),
      setCursorOffset: mock(() => {}),
    }
    rerender(app, downOneProps)
    expect(capturedApi!.onHistoryDown()).toBe(false)
    expect(downOneProps.onSetInput).toHaveBeenLastCalledWith(
      'latest',
      'prompt',
      {},
    )

    const downTwoProps = {
      ...downOneProps,
      input: 'latest',
      onSetInput: mock(() => {}),
      setCursorOffset: mock(() => {}),
    }
    rerender(app, downTwoProps)
    expect(capturedApi!.onHistoryDown()).toBe(false)
    expect(downTwoProps.onSetInput).toHaveBeenLastCalledWith(
      'typed draft',
      'prompt',
      {},
    )
  })
})
