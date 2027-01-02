import type { CollapsedReadSearchGroup, RenderableMessage } from '../../types/message.js'
import { hasAnyToolInProgress } from '../../utils/collapseReadSearch.js'

type Attachment = Extract<RenderableMessage, { type: 'attachment' }>['attachment']

export type DiagnosticsGlyphContext = {
  /** Effective verbose state of the message being inspected. */
  isVerbose: (message: RenderableMessage, index: number) => boolean
  /** Whether non-skippable content follows the message at `index`. */
  hasContentAfter: (index: number) => boolean
  inProgressToolUseIDs: ReadonlySet<string>
  isLoading: boolean
  isTranscriptMode: boolean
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
    // Deferred/collapsed message lists keep hidden rows (thinking blocks,
    // suppressed attachments, ...) between visible ones. Look past them so
    // the glyph is decided against the row the user actually sees above.
    if (rendersNothing(prev, i, ctx)) continue
    return !hasTrailingResponseContent(prev, i, ctx)
  }
  return true
}

function rendersNothing(
  msg: RenderableMessage,
  index: number,
  ctx: DiagnosticsGlyphContext,
): boolean {
  switch (msg.type) {
    case 'assistant': {
      const block = msg.message.content[0]
      if (block?.type === 'server_tool_use') return true
      if (
        (block?.type === 'thinking' || block?.type === 'redacted_thinking') &&
        !ctx.isTranscriptMode &&
        !ctx.isVerbose(msg, index)
      ) {
        return true
      }
      return false
    }
    case 'system':
      return msg.subtype === 'microcompact_boundary'
    case 'attachment':
      return attachmentRendersNothing(
        msg.attachment,
        ctx.isVerbose(msg, index),
        ctx.isTranscriptMode,
      )
    default:
      return false
  }
}

/** Mirrors AttachmentMessage's conditional `return null` branches. */
function attachmentRendersNothing(
  attachment: Attachment,
  verbose: boolean,
  isTranscriptMode: boolean,
): boolean {
  switch (attachment.type) {
    case 'diagnostics':
      return attachment.files.length === 0
    case 'skill_listing':
      return attachment.isInitial
    case 'agent_listing_delta':
      return attachment.isInitial || attachment.addedTypes.length === 0
    case 'invoked_skills':
      return attachment.skills.length === 0
    case 'queued_command': {
      const origin =
        attachment.origin ??
        (attachment.commandMode === 'task-notification'
          ? ({ kind: 'task-notification' } as const)
          : undefined)
      if (origin?.kind === 'channel') return false
      if (origin !== undefined || attachment.isMeta) return true
      return (
        attachment.commandMode !== undefined &&
        attachment.commandMode !== 'prompt'
      )
    }
    case 'async_hook_response':
      return (
        (attachment.hookEvent === 'SessionStart' && !verbose) ||
        (!verbose && !isTranscriptMode)
      )
    case 'hook_blocking_error':
    case 'hook_non_blocking_error':
    case 'hook_error_during_execution':
    case 'hook_stopped_continuation':
      return (
        attachment.hookEvent === 'Stop' ||
        attachment.hookEvent === 'SubagentStop'
      )
    default:
      return false
  }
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
