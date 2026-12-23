/**
 * Identifies which entry point issued a model query. Used for per-source
 * scheduling, the anti-repetition guard, and telemetry attribution.
 *
 * Recovered from the values passed at every `querySource:` call site and the
 * predicate in services/antiRepetition/config.ts. The template-literal arms
 * cover dynamically-suffixed sources (per output style, builtin agents).
 */
export type QuerySource =
  | 'repl_main_thread'
  | `repl_main_thread:outputStyle:${string}`
  | 'sdk'
  | 'agent:default'
  | 'agent:custom'
  | `agent:builtin:${string}`
  | 'compact'
  | 'advisor'
  | 'agent_creation'
  | 'agent_summary'
  | 'memory_consolidation'
  | 'auto_mode'
  | 'auto_mode_critique'
  | 'away_summary'
  | 'bash_extract_prefix'
  | 'extract_memories'
  | 'generate_session_title'
  | 'goal_check'
  | 'hook_agent'
  | 'hook_prompt'
  | 'magic_docs'
  | 'mcp_datetime_parse'
  | 'memdir_relevance'
  | 'model_validation'
  | 'permission_explainer'
  | 'rename_generate_name'
  | 'session_memory'
  | 'session_search'
  | 'side_question'
  | 'skill_improvement_apply'
  | 'supervisor'
  | 'tool_use_summary_generation'
  | 'verification_agent'
  | 'bash_classifier'
  | 'web_fetch_apply'
  | 'web_search_tool'
