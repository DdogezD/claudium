import { afterEach, describe, expect, test } from 'bun:test'
import {
  clearTerminalImageRegistry,
  computeTerminalImageLayout,
  detectTerminalImageSupport,
  getTerminalImagePayload,
  recordDa1SixelSupport,
  registerTerminalImage,
  resetTerminalImageSupport,
  stripTerminalImageTokens,
  substituteTerminalImageTokens,
  supportsTerminalImages,
  TERMINAL_IMAGE_CELL_MARKER,
  wrapTerminalImageSequence,
} from './terminalImage.js'

afterEach(() => {
  resetTerminalImageSupport()
  clearTerminalImageRegistry()
})

describe('detectTerminalImageSupport', () => {
  test('returns none for an empty environment', () => {
    expect(detectTerminalImageSupport({})).toEqual({
      protocol: null,
      multiplexer: null,
      forced: false,
      source: 'none',
      reason: 'env-none',
    })
    expect(supportsTerminalImages({})).toBe(false)
  })

  test('WT_SESSION selects sixel', () => {
    const result = detectTerminalImageSupport({ WT_SESSION: 'abc' })
    expect(result.protocol).toBe('sixel')
    expect(result.source).toBe('env')
    expect(result.reason).toBe('wt-session')
  })

  test('Kitty env heuristics select kitty', () => {
    expect(detectTerminalImageSupport({ KITTY_WINDOW_ID: '1' }).protocol).toBe(
      'kitty',
    )
    expect(detectTerminalImageSupport({ TERM: 'xterm-kitty' }).protocol).toBe(
      'kitty',
    )
    expect(detectTerminalImageSupport({ TERM: 'xterm-ghostty' }).protocol).toBe(
      'kitty',
    )
    expect(
      detectTerminalImageSupport({ TERM_PROGRAM: 'ghostty' }).protocol,
    ).toBe('kitty')
  })

  test('iTerm.app selects iterm2', () => {
    const result = detectTerminalImageSupport({ TERM_PROGRAM: 'iTerm.app' })
    expect(result.protocol).toBe('iterm2')
    expect(result.reason).toBe('iterm2')
  })

  test('CLAUDIUM_TERMINAL_IMAGES overrides detection including off and auto', () => {
    expect(
      detectTerminalImageSupport({
        WT_SESSION: 'abc',
        CLAUDIUM_TERMINAL_IMAGES: 'kitty',
      }),
    ).toMatchObject({ protocol: 'kitty', forced: true, source: 'override' })

    expect(
      detectTerminalImageSupport({
        WT_SESSION: 'abc',
        CLAUDIUM_TERMINAL_IMAGES: 'off',
      }).protocol,
    ).toBeNull()

    expect(
      detectTerminalImageSupport({
        WT_SESSION: 'abc',
        CLAUDIUM_TERMINAL_IMAGES: 'auto',
      }).protocol,
    ).toBe('sixel')

    expect(
      detectTerminalImageSupport({
        TERM_PROGRAM: 'iTerm.app',
        CLAUDIUM_TERMINAL_IMAGES: 'iterm',
      }).protocol,
    ).toBe('iterm2')
  })

  test('CLAUDE_CODE_FORCE_TERMINAL_IMAGES is accepted as a fallback override', () => {
    expect(
      detectTerminalImageSupport({
        CLAUDE_CODE_FORCE_TERMINAL_IMAGES: 'sixel',
      }),
    ).toMatchObject({ protocol: 'sixel', forced: true, source: 'override' })

    expect(
      detectTerminalImageSupport({
        WT_SESSION: 'abc',
        CLAUDE_CODE_FORCE_TERMINAL_IMAGES: 'kitty',
      }).protocol,
    ).toBe('kitty')

    // The newer variable takes precedence when both are set.
    expect(
      detectTerminalImageSupport({
        CLAUDIUM_TERMINAL_IMAGES: 'off',
        CLAUDE_CODE_FORCE_TERMINAL_IMAGES: 'kitty',
      }).protocol,
    ).toBeNull()
  })

  test('tmux is conservative by default and wraps forced protocols', () => {
    expect(
      detectTerminalImageSupport({ TMUX: '/tmp/tmux,1,0', WT_SESSION: 'abc' }),
    ).toMatchObject({
      protocol: null,
      multiplexer: 'tmux',
      forced: false,
      reason: 'multiplexer-conservative',
    })

    const forced = detectTerminalImageSupport({
      TMUX: '/tmp/tmux,1,0',
      WT_SESSION: 'abc',
      CLAUDIUM_TERMINAL_IMAGES: 'sixel',
    })
    expect(forced.protocol).toBe('sixel')
    expect(forced.forced).toBe(true)
    expect(forced.multiplexer).toBe('tmux')
  })

  test('DA1 probe result is used when env heuristics are inconclusive', () => {
    recordDa1SixelSupport(true)
    const result = detectTerminalImageSupport({})
    expect(result.protocol).toBe('sixel')
    expect(result.source).toBe('da1')
  })
})

describe('multiplexer wrapping', () => {
  test('tmux doubles ESC and wraps in DCS passthrough', () => {
    const wrapped = wrapTerminalImageSequence('\x1bPq\x1b\\', 'tmux')
    expect(wrapped).toBe('\x1bPtmux;\x1b\x1bPq\x1b\x1b\\\x1b\\')
  })

  test('screen wraps without doubling and null is identity', () => {
    expect(wrapTerminalImageSequence('\x1bPq\x1b\\', 'screen')).toBe(
      '\x1bP\x1bPq\x1b\\\x1b\\',
    )
    expect(wrapTerminalImageSequence('\x1bPq\x1b\\', null)).toBe('\x1bPq\x1b\\')
  })
})

describe('computeTerminalImageLayout', () => {
  test('fits aspect ratio into cell bounds without upscaling small images', () => {
    const layout = computeTerminalImageLayout(100, 100, {
      maxCols: 10,
      maxRows: 10,
      cellWidth: 10,
      cellHeight: 20,
    })
    expect(layout.cols).toBe(10)
    expect(layout.rows).toBe(5)
    expect(layout.pixelWidth).toBe(100)
    expect(layout.pixelHeight).toBe(100)

    const small = computeTerminalImageLayout(4, 4, {
      maxCols: 10,
      maxRows: 10,
      cellWidth: 10,
      cellHeight: 20,
    })
    expect(small.scaledWidth).toBe(4)
    expect(small.scaledHeight).toBe(4)
    expect(small.cols).toBe(1)
    expect(small.rows).toBe(1)
    expect(small.pixelWidth).toBe(10)
    expect(small.pixelHeight).toBe(20)
  })

  test('supports explicit cell targets and defaults', () => {
    const layout = computeTerminalImageLayout(200, 50, { cols: 10, rows: 2 })
    expect(layout).toMatchObject({
      cols: 10,
      rows: 2,
      pixelWidth: 100,
      pixelHeight: 40,
      cellWidth: 10,
      cellHeight: 20,
    })

    const defaults = computeTerminalImageLayout(400, 200)
    expect(defaults.cols).toBeLessThanOrEqual(40)
    expect(defaults.rows).toBeLessThanOrEqual(10)
  })
})

describe('sentinel registry and substitution', () => {
  test('registers an image and substitutes anchor and cell markers', () => {
    const registered = registerTerminalImage({
      protocol: 'sixel',
      data: '\x1bPqDATA\x1b\\',
      sequence: '\x1bPqDATA\x1b\\',
      cols: 2,
      rows: 1,
      pixelWidth: 20,
      pixelHeight: 20,
      width: 2,
      height: 1,
      cellWidth: 10,
      cellHeight: 20,
    })
    expect(getTerminalImagePayload(registered.token)).toMatchObject({
      cols: 2,
      rows: 1,
      protocol: 'sixel',
    })

    const content = `A${registered.token}${TERMINAL_IMAGE_CELL_MARKER}B`
    const substituted = substituteTerminalImageTokens(content)
    expect(substituted).toBe(
      'A\x1b7\x1bPqDATA\x1b\\\x1b8\x1b[C\x1b[CB',
    )
    expect(substituted.includes(TERMINAL_IMAGE_CELL_MARKER)).toBe(false)
    expect(stripTerminalImageTokens(content)).toBe('A  B')
  })

  test('leaves ordinary content untouched', () => {
    expect(substituteTerminalImageTokens('hello')).toBe('hello')
    expect(stripTerminalImageTokens('hello')).toBe('hello')
    const unknown = '\uE000not-registered\uE001'
    expect(substituteTerminalImageTokens(unknown)).toBe(unknown)
  })
})
