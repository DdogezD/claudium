/**
 * Types for the contextual spinner-tip system.
 */

import type { ThemeName } from '../../utils/theme.js'
import type { FileStateCache } from '../../utils/fileStateCache.js'

/**
 * Context passed to a tip's `isRelevant` predicate and `content` renderer.
 */
export type TipContext = {
  /** Active color theme, used to style tip content. */
  theme?: ThemeName
  /** Cache of files read this session, used to detect relevant workflows. */
  readFileState?: FileStateCache
  /** Bash commands run this session, used to detect relevant workflows. */
  bashTools?: Set<string>
}

/**
 * A single spinner tip.
 */
export type Tip = {
  /** Stable identifier used for history and cooldown tracking. */
  id: string
  /** Renders the tip text; may use the provided context (e.g. theme colors). */
  content: (context: TipContext) => string | Promise<string>
  /** Minimum number of sessions since last shown before it can reappear. */
  cooldownSessions: number
  /** Predicate deciding whether this tip applies to the current context. */
  isRelevant: (context?: TipContext) => boolean | Promise<boolean>
}
