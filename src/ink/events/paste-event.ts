import { TerminalEvent } from './terminal-event.js'

/**
 * Bracketed-paste event.
 *
 * Dispatched when the terminal delivers a bracketed paste (enabled via
 * DECSET 2004). `content` is the pasted text with the paste markers removed.
 * Bubbles so a container's onPaste sees pastes from descendant inputs.
 */
export class PasteEvent extends TerminalEvent {
  /** Pasted text, markers stripped. */
  readonly content: string

  constructor(content: string) {
    super('paste', { bubbles: true, cancelable: true })
    this.content = content
  }
}
