import { TerminalEvent } from './terminal-event.js'

/**
 * Terminal resize event.
 *
 * Dispatched when the terminal's viewport dimensions change. `columns` and
 * `rows` are the new size in cells. Not cancelable — layout consumers observe
 * it after the fact.
 */
export class ResizeEvent extends TerminalEvent {
  readonly columns: number
  readonly rows: number

  constructor(columns: number, rows: number) {
    super('resize', { bubbles: true, cancelable: false })
    this.columns = columns
    this.rows = rows
  }
}
