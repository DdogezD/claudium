import type { CollapsedReadSearchGroup, RenderableMessage } from '../../types/message.js'
import { hasAnyToolInProgress } from '../../utils/collapseReadSearch.js'

export type DiagnosticsGlyphContext = {
  /** Effective verbose state of the message being inspected. */
  isVerbose: (message: RenderableMessage, index: number) => boolean
  /** Whether non-skippable content follows the message at `index`. */
  hasContentAfter: (index: number) => boolean
  inProgressToolUseIDs: ReadonlySet<string>
  isLoading: boolean
}

/**
 * Whether a diagnostics notice should draw the branch glyph on its first row.
 *
 * Diagnostics notices hang beneath the preceding rendered message by default.
 * If that message already ends in hanging response content (tool output, an
 * attachment line, an active collapse-group hint, or an earlier diagnostics
 * notice), the notice continues that stack without repeating the glyph.
 */
export function shouldShowDiagnosticsGlyph(
  messages: readonly RenderableMessage[],
  index: number,
  ctx: DiagnosticsGlyphContext,
): boolean {
  for (let i = index - 1; i >= 0; i--) {
    const prev = messages[i]!
    if (
      prev.type === 'attachment' &&
      prev.attachment.type === 'diagnostics' &&
      prev.attachment.files.length === 0
    ) {
      // Empty diagnostics attachments render null; keep looking at the row
      // the user actually sees above this notice.
      continue
    }
    return !hasTrailingResponseContent(prev, i, ctx)
  }
  return true
}

function hasTrailingResponseContent(
  msg: RenderableMessage,
  index: number,
  ctx: DiagnosticsGlyphContext,
): boolean {
  switch (msg.type) {
    case 'attachment':
      return true
    case 'user':
      return msg.message.content[0]?.type === 'tool_result'
    case 'collapsed_read_search':
      return collapsedGroupHasTrailingResponse(msg, index, ctx)
    case 'grouped_tool_use':
      return true
    case 'assistant':
    case 'system':
      return false
  }
}

function collapsedGroupHasTrailingResponse(
  msg: CollapsedReadSearchGroup,
  index: number,
  ctx: DiagnosticsGlyphContext,
): boolean {
  if (ctx.isVerbose(msg, index)) return true
  if ((msg.hookTotalMs ?? 0) > 0) return true
  const isActive =
    hasAnyToolInProgress(msg, ctx.inProgressToolUseIDs) ||
    (ctx.isLoading && !ctx.hasContentAfter(index))
  if (!isActive) return false
  // Mirrors CollapsedReadSearchContent's incomingHint fallbacks: the active
  // group renders its hint row only when there is a hint to display.
  return (
    msg.latestDisplayHint !== undefined ||
    msg.readFilePaths.length > 0 ||
    msg.searchArgs.length > 0
  )
}
