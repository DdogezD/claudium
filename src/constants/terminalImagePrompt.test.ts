import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { PassThrough, Writable } from 'node:stream'
import { renderSync } from '../ink/root.js'
import instances from '../ink/instances.js'
import { getSystemPrompt, getTerminalImageSection } from './prompts.js'
import { getIsNonInteractiveSession, setIsInteractive, clearSystemPromptSectionState } from '../bootstrap/state.js'
import {
  recordDa1SixelSupport,
  resetTerminalImageSupport,
} from '../utils/terminalImage.js'
import { localImagePathFromHref } from '../utils/markdown.js'

const ENV_KEYS = [
  'WT_SESSION',
  'KITTY_WINDOW_ID',
  'TERM',
  'TERM_PROGRAM',
  'TMUX',
  'STY',
  'CLAUDIUM_TERMINAL_IMAGES',
  'CLAUDE_CODE_FORCE_TERMINAL_IMAGES',
] as const

describe('getTerminalImageSection', () => {
  let savedEnv: Record<string, string | undefined>
  let savedInteractive: boolean

  beforeEach(() => {
    savedEnv = {}
    for (const k of ENV_KEYS) {
      savedEnv[k] = process.env[k]
      delete process.env[k]
    }
    resetTerminalImageSupport()
    savedInteractive = !getIsNonInteractiveSession()
    setIsInteractive(true)
  })

  afterEach(() => {
    for (const k of ENV_KEYS) {
      if (savedEnv[k] === undefined) delete process.env[k]
      else process.env[k] = savedEnv[k]
    }
    resetTerminalImageSupport()
    setIsInteractive(savedInteractive)
  })


  test('includes instructions with protocol name for Windows Terminal (sixel)', () => {
    process.env.WT_SESSION = 'test-wt-session'
    const section = getTerminalImageSection()
    expect(section).not.toBeNull()
    expect(section).toContain('sixel')
    expect(section).toContain('![screenshot of chart]')
    expect(section).toContain('own paragraph')
  })

  test('includes instructions when Sixel was detected via DA1 attributes', () => {
    process.env.TERM = 'xterm-256color'
    recordDa1SixelSupport(true)
    const section = getTerminalImageSection()
    expect(section).not.toBeNull()
    expect(section).toContain('sixel')
  })

  test('includes instructions for kitty protocol', () => {
    process.env.TERM = 'xterm-kitty'
    const section = getTerminalImageSection()
    expect(section).not.toBeNull()
    expect(section).toContain('kitty')
  })

  test('returns null when terminal has no image support', () => {
    process.env.TERM = 'xterm-256color'
    expect(getTerminalImageSection()).toBeNull()
  })

  test('returns null for non-interactive (-p) sessions even when images are supported', () => {
    process.env.WT_SESSION = 'test-wt-session'
    setIsInteractive(false)
    expect(getTerminalImageSection()).toBeNull()
  })

  test('getSystemPrompt includes the section for image-capable terminals and omits it otherwise', async () => {
    process.env.TERM = 'xterm-256color'
    const plain = await getSystemPrompt([], 'test-model')
    expect(plain.some(s => s.includes('# Inline terminal images'))).toBe(false)

    process.env.WT_SESSION = 'test-wt-session'
    clearSystemPromptSectionState()
    const prevSimple = process.env.CLAUDE_CODE_SIMPLE
    delete process.env.CLAUDE_CODE_SIMPLE
    const withImages = await getSystemPrompt([], 'test-model')
    if (prevSimple !== undefined) process.env.CLAUDE_CODE_SIMPLE = prevSimple
    expect(withImages.some(s => s.includes('# Inline terminal images'))).toBe(true)
  })
})

describe('localImagePathFromHref', () => {
  test('accepts POSIX absolute paths, Windows drive paths and file:// URLs', () => {
    expect(localImagePathFromHref('/tmp/chart.png')).toBe('/tmp/chart.png')
    expect(localImagePathFromHref('C:/Users/me/chart.png')).toBe('C:/Users/me/chart.png')
    expect(localImagePathFromHref('D:\\pics\\a.png')).toBe('D:\\pics\\a.png')
    expect(localImagePathFromHref('file:///tmp/my%20chart.png')).toBe('/tmp/my chart.png')
    expect(localImagePathFromHref('file:///C:/Users/me/chart.png')).toBe('C:/Users/me/chart.png')
  })

  test('rejects remote URLs, relative paths and empty hrefs', () => {
    expect(localImagePathFromHref('https://example.com/a.png')).toBeNull()
    expect(localImagePathFromHref('./chart.png')).toBeNull()
    expect(localImagePathFromHref('')).toBeNull()
  })
})

test('Markdown renders standalone local image paragraphs via the Image component', async () => {
  process.env.CLAUDE_CODE_NO_FLICKER = '1'
  const React = await import('react')
  const { Markdown } = await import('../components/Markdown.js')
  const { AppStoreContext, getDefaultAppState } = await import('../state/AppState.js')
  const { createStore } = await import('../state/store.js')
  ;(globalThis as { MACRO?: unknown }).MACRO ??= { VERSION: 'test', BUILD_TIME: 'test', PACKAGE_URL: 'test' }

  const stdout = Object.assign(
    new Writable({ write(_c: unknown, _e: unknown, done: () => void) { done() } }),
    { columns: 80, rows: 24, isTTY: true },
  ) as unknown as NodeJS.WriteStream
  const stdin = new PassThrough() as unknown as NodeJS.ReadStream
  Object.assign(stdin, { isTTY: true, isRaw: false, setRawMode: () => {}, ref: () => {}, unref: () => {} })
  const app = renderSync(
    React.createElement(AppStoreContext.Provider, { value: createStore(getDefaultAppState()) },
      React.createElement(Markdown, null, 'Before\n\n![pixel](/nonexistent-test-image.png)\n\nAfter')),
    { stdout, stdin, patchConsole: false, exitOnCtrlC: false },
  )
  try {
    await new Promise(r => setTimeout(r, 400))
    const ink = instances.get(stdout) as any
    const screen = ink.frontFrame.screen
    let out = ''
    for (let y = 0; y < screen.height; y++) {
      for (let x = 0; x < screen.width; x++) out += screen.charPool.get(screen.cells[(y * screen.width + x) * 2])
      out += '\n'
    }
    expect(out).toContain('/nonexistent-test-image.png')
    expect(out).not.toContain('![pixel]')
    expect(out).toContain('Before')
    expect(out).toContain('After')
  } finally {
    app.unmount()
    app.cleanup?.()
  }
})

test('Markdown groups multiple images in one paragraph into a row container', async () => {
  const { PassThrough, Writable } = await import('node:stream')
  const React = await import('react')
  const { createStore } = await import('../state/store.js')
  const { AppStoreContext, getDefaultAppState } = await import('../state/AppState.js')
  const { createElement } = React
  const { Jimp } = await import('jimp')
  const { mkdtempSync, writeFileSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const { Markdown } = await import('../components/Markdown.js')
  const { ThemeProvider } = await import('../components/design-system/ThemeProvider.js')
  process.env.CLAUDIUM_TERMINAL_IMAGES = 'off' // force fallback text for each path

  const dir = mkdtempSync(join(tmpdir(), 'claudium-multi-img-'))
  const paths = ['a.png', 'b.png', 'c.png'].map(n => {
    const p = join(dir, n)
    writeFileSync(p, Buffer.from('png'))
    return p
  })
  void Jimp

  const { PassThrough: PT } = await import('node:stream')
  const stdout = Object.assign(
    new Writable({ write(_c: unknown, _e: unknown, done: () => void) { done() } }),
    { columns: 120, rows: 30, isTTY: true },
  ) as unknown as NodeJS.WriteStream
  const stdin = new PT() as unknown as NodeJS.ReadStream
  Object.assign(stdin, { isTTY: true, isRaw: false, setRawMode: () => {}, ref: () => {}, unref: () => {} })
  const store = createStore(getDefaultAppState())
  const mdText = `Before\n\n![one](${paths[0]}) ![two](${paths[1]})\n![three](${paths[2]})\n\nAfter`
  const app = renderSync(
    createElement(AppStoreContext.Provider, { value: store }, createElement(Markdown, null, mdText)),
    { stdout, stdin, patchConsole: false, exitOnCtrlC: false },
  )
  try {
    await new Promise(r => setTimeout(r, 400))
    const ink = instances.get(stdout) as any
    const s = ink.frontFrame.screen
    const lines: string[] = []
    for (let y = 0; y < s.height; y++) {
      let line = ''
      for (let x = 0; x < s.width; x++) line += s.charPool.get(s.cells[(y * s.width + x) * 2])
      lines.push(line.trimEnd())
    }
    const all = lines.join('\n')
    expect(all).toContain(paths[0]!)
    expect(all).toContain(paths[2]!)
    // a.png and b.png are on the same row when rendered together
    const rowWithA = lines.findIndex(l => l.includes(paths[0]!))
    expect(lines[rowWithA]).toContain(paths[1]!)
    expect(all).toContain('After')
  } finally {
    app.unmount()
    delete process.env.CLAUDIUM_TERMINAL_IMAGES
  }
}, 15000)
