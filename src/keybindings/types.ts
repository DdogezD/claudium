/**
 * Keybinding type definitions.
 *
 * These types are shared by the parser, resolver, matcher and the UI components
 * that display configured shortcuts. They are derived from the concrete values
 * produced by parser.ts and consumed by match.ts/resolver.ts.
 */

/**
 * UI contexts where keybindings can be active.
 *
 * Mirrors the VALID_CONTEXTS list in validate.ts plus the internal `Scroll` and
 * `MessageActions` contexts that are registered by ScrollKeybindingHandler and
 * messageActions. Context-specific bindings take precedence over `Global`.
 */
export type KeybindingContextName =
  | 'Global'
  | 'Chat'
  | 'Autocomplete'
  | 'Confirmation'
  | 'Help'
  | 'Transcript'
  | 'HistorySearch'
  | 'Task'
  | 'ThemePicker'
  | 'Settings'
  | 'Tabs'
  | 'Attachments'
  | 'Footer'
  | 'MessageSelector'
  | 'DiffDialog'
  | 'ModelPicker'
  | 'Select'
  | 'Plugin'
  | 'Scroll'
  | 'MessageActions'

/**
 * A single parsed keystroke, e.g. "ctrl+shift+k".
 * Produced by `parseKeystroke` and matched against Ink's `Key` object.
 */
export type ParsedKeystroke = {
  /** Normalized key name (e.g. "escape", "enter", "up", "a", "1", " ") */
  key: string
  ctrl: boolean
  alt: boolean
  shift: boolean
  meta: boolean
  super: boolean
}

/**
 * A chord is a sequence of keystrokes, e.g. "ctrl+k ctrl+s".
 * Produced by `parseChord`.
 */
export type Chord = ParsedKeystroke[]

/**
 * A block of bindings for a single context, as written in keybindings.json.
 * `bindings` maps a keystroke/chord pattern to an action string, or `null` to
 * explicitly unbind a default shortcut.
 */
export type KeybindingBlock = {
  context: KeybindingContextName
  bindings: Record<string, string | null>
}

/**
 * A parsed binding: the chord, the action it triggers (null = unbound) and the
 * context the binding belongs to. Produced by `parseBindings`.
 */
export type ParsedBinding = {
  chord: Chord
  action: string | null
  context: KeybindingContextName
}

/**
 * A known keybinding action identifier.
 *
 * Includes the canonical action list from schema.ts plus the internal
 * scroll/selection/messageActions actions that are only bound in the default
 * config, and the dynamic `command:` namespace for slash-command bindings.
 */
export type KeybindingAction =
  // app-level actions
  | 'app:interrupt'
  | 'app:exit'
  | 'app:toggleTodos'
  | 'app:toggleTranscript'
  | 'app:toggleBrief'
  | 'app:toggleTeammatePreview'
  | 'app:toggleTerminal'
  | 'app:redraw'
  | 'app:globalSearch'
  | 'app:quickOpen'
  // history navigation
  | 'history:search'
  | 'history:previous'
  | 'history:next'
  // chat input actions
  | 'chat:cancel'
  | 'chat:killAgents'
  | 'chat:cycleMode'
  | 'chat:thinkingToggle'
  | 'chat:submit'
  | 'chat:newline'
  | 'chat:undo'
  | 'chat:externalEditor'
  | 'chat:stash'
  | 'chat:imagePaste'
  | 'chat:messageActions'
  // autocomplete menu
  | 'autocomplete:accept'
  | 'autocomplete:dismiss'
  | 'autocomplete:previous'
  | 'autocomplete:next'
  // confirmation dialog
  | 'confirm:yes'
  | 'confirm:no'
  | 'confirm:previous'
  | 'confirm:next'
  | 'confirm:nextField'
  | 'confirm:previousField'
  | 'confirm:cycleMode'
  | 'confirm:toggle'
  | 'confirm:toggleExplanation'
  // tabs navigation
  | 'tabs:next'
  | 'tabs:previous'
  // transcript viewer
  | 'transcript:toggleShowAll'
  | 'transcript:exit'
  // history search
  | 'historySearch:next'
  | 'historySearch:accept'
  | 'historySearch:cancel'
  | 'historySearch:execute'
  // task/agent actions
  | 'task:background'
  // theme picker
  | 'theme:toggleSyntaxHighlighting'
  // help menu
  | 'help:dismiss'
  // attachment navigation
  | 'attachments:next'
  | 'attachments:previous'
  | 'attachments:remove'
  | 'attachments:exit'
  // footer indicators
  | 'footer:up'
  | 'footer:down'
  | 'footer:next'
  | 'footer:previous'
  | 'footer:openSelected'
  | 'footer:clearSelection'
  | 'footer:close'
  // message selector (rewind)
  | 'messageSelector:up'
  | 'messageSelector:down'
  | 'messageSelector:top'
  | 'messageSelector:bottom'
  | 'messageSelector:select'
  // diff dialog
  | 'diff:dismiss'
  | 'diff:previousSource'
  | 'diff:nextSource'
  | 'diff:back'
  | 'diff:viewDetails'
  | 'diff:previousFile'
  | 'diff:nextFile'
  // model picker
  | 'modelPicker:decreaseEffort'
  | 'modelPicker:increaseEffort'
  // select component
  | 'select:next'
  | 'select:previous'
  | 'select:accept'
  | 'select:cancel'
  // plugin dialog
  | 'plugin:toggle'
  | 'plugin:install'
  // permission dialog
  | 'permission:toggleDebug'
  // settings config panel
  | 'settings:search'
  | 'settings:retry'
  | 'settings:close'
  // voice
  | 'voice:pushToTalk'
  // scroll / selection (default bindings only)
  | 'scroll:pageUp'
  | 'scroll:pageDown'
  | 'scroll:lineUp'
  | 'scroll:lineDown'
  | 'scroll:top'
  | 'scroll:bottom'
  | 'selection:copy'
  // dynamic namespaces
  | `messageActions:${string}`
  | `command:${string}`
