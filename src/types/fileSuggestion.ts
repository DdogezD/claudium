/**
 * Shape of the JSON written to a `fileSuggestion` command's stdin.
 *
 * Mirrors `{ ...createBaseHookInput(), query }` built in
 * `hooks/fileSuggestions.ts`.
 */
export type FileSuggestionCommandInput = {
  session_id: string
  transcript_path: string
  cwd: string
  permission_mode?: string
  agent_id?: string
  agent_type?: string

  /** The partial path the user has typed so far. */
  query: string
}
