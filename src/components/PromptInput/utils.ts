import type { Key } from '../../ink.js'
import stripAnsi from 'strip-ansi'
import { getGlobalConfig } from '../../utils/config.js'
import { env } from '../../utils/env.js'
/**
 * Helper function to check if vim mode is currently enabled
 * @returns boolean indicating if vim mode is active
 */
export function isVimModeEnabled(): boolean {
  const config = getGlobalConfig()
  return config.editorMode === 'vim'
}

export function getNewlineInstructions(): string {
  return 'enter to submit'
}

/**
 * True when the keystroke is a printable character that does not begin
 * with whitespace — i.e., a normal letter/digit/symbol the user typed.
 * Used to gate the lazy space inserted after an image pill.
 */
export function isNonSpacePrintable(input: string, key: Key): boolean {
  if (
    key.ctrl ||
    key.meta ||
    key.escape ||
    key.return ||
    key.tab ||
    key.backspace ||
    key.delete ||
    key.upArrow ||
    key.downArrow ||
    key.leftArrow ||
    key.rightArrow ||
    key.pageUp ||
    key.pageDown ||
    key.home ||
    key.end
  ) {
    return false
  }
  return input.length > 0 && !/^\s/.test(input) && !input.startsWith('\x1b')
}

/**
 * Normalize text pasted from the clipboard (or a bracketed paste):
 * strip ANSI escapes, collapse CRLF/CR to a single LF, expand tabs.
 * CRLF must collapse first — Windows clipboards emit \r\n, and replacing
 * only \r would turn every break into a blank line.
 */
export function normalizePastedText(rawText: string): string {
  return stripAnsi(rawText).replace(/\r\n/g, '\n').replace(/\r/g, '\n').replaceAll('\t', '    ')
}
