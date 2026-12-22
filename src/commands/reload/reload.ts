import { getProjectRoot } from '../../bootstrap/state.js'
import { clearCommandMemoizationCaches } from '../../commands.js'
import {
  clearSkillCaches,
  getSkillDirCommands,
  notifySkillsLoaded,
} from '../../skills/loadSkillsDir.js'
import type { LocalCommandCall } from '../../types/command.js'
import { refreshActivePlugins } from '../../utils/plugins/refresh.js'
import { plural } from '../../utils/stringUtils.js'

export const call: LocalCommandCall = async (_args, context) => {
  // Refresh plugins first: refreshActivePlugins clears all command caches
  // (including skill memoization) before reloading plugin components.
  const r = await refreshActivePlugins(context.setAppState)

  // Re-scan skill directories and invalidate command-list memoization so the
  // refreshed skills are picked up by getCommands()/getSkillToolCommands().
  clearSkillCaches()
  const skillDirCommands = await getSkillDirCommands(getProjectRoot())
  clearCommandMemoizationCaches()
  // Notify listeners (skill watcher/REPL/headless) so the slash command list
  // is refreshed in the running session.
  notifySkillsLoaded()

  const parts = [
    n(r.enabled_count, 'plugin'),
    n(skillDirCommands.length, 'skill'),
    n(r.command_count, 'plugin command'),
    n(r.agent_count, 'agent'),
    n(r.hook_count, 'hook'),
    // "plugin MCP/LSP" disambiguates from user-config/built-in servers,
    // which /reload doesn't touch. Commands/hooks are plugin-only;
    // agent_count is total agents (incl. built-ins). (gh-31321)
    n(r.mcp_count, 'plugin MCP server'),
    n(r.lsp_count, 'plugin LSP server'),
  ]
  let msg = `Reloaded: ${parts.join(' · ')}`

  if (r.error_count > 0) {
    msg += `\n${n(r.error_count, 'error')} during load. Run /doctor for details.`
  }

  return { type: 'text', value: msg }
}

function n(count: number, noun: string): string {
  return `${count} ${plural(count, noun)}`
}
