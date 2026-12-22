import { afterEach, describe, expect, mock, spyOn, test } from 'bun:test'
import * as state from '../../bootstrap/state.js'
import * as commands from '../../commands.js'
import { findCommand } from '../../commands.js'
import * as loadSkillsDir from '../../skills/loadSkillsDir.js'
import * as pluginRefresh from '../../utils/plugins/refresh.js'
import reload from './index.js'
import { call } from './reload.js'

const defaultRefreshResult: pluginRefresh.RefreshActivePluginsResult = {
  enabled_count: 2,
  disabled_count: 0,
  command_count: 3,
  agent_count: 4,
  hook_count: 5,
  mcp_count: 1,
  lsp_count: 0,
  error_count: 0,
  agentDefinitions: { allAgents: [] } as any,
  pluginCommands: [],
}

afterEach(() => {
  mock.restore()
})

describe('/reload command metadata', () => {
  test('merges reload-skills and reload-plugins under reload with aliases', () => {
    expect(reload.name).toBe('reload')
    expect(reload.aliases).toEqual(['reload-plugins', 'reload-skills'])
    expect(reload.description.toLowerCase()).toContain('skills')
    expect(reload.description.toLowerCase()).toContain('plugins')
    expect(reload.supportsNonInteractive).toBe(false)
    expect(findCommand('reload', [reload])).toBe(reload)
    expect(findCommand('reload-plugins', [reload])).toBe(reload)
    expect(findCommand('reload-skills', [reload])).toBe(reload)
  })
})

describe('/reload execution', () => {
  test('refreshes plugins and skill directories and reports combined counts', async () => {
    const setAppState = mock(() => {})
    const refreshSpy = spyOn(
      pluginRefresh,
      'refreshActivePlugins',
    ).mockResolvedValue(defaultRefreshResult)
    const clearSkillSpy = spyOn(loadSkillsDir, 'clearSkillCaches').mockImplementation(
      () => {},
    )
    const getSkillDirSpy = spyOn(
      loadSkillsDir,
      'getSkillDirCommands',
    ).mockResolvedValue([{} as any, {} as any])
    const notifySpy = spyOn(
      loadSkillsDir,
      'notifySkillsLoaded',
    ).mockImplementation(() => {})
    const projectRootSpy = spyOn(state, 'getProjectRoot').mockReturnValue(
      '/test/project',
    )
    const clearMemoSpy = spyOn(
      commands,
      'clearCommandMemoizationCaches',
    ).mockImplementation(() => {})

    const result = await call('', { setAppState } as any)

    expect(refreshSpy).toHaveBeenCalledWith(setAppState)
    expect(clearSkillSpy).toHaveBeenCalledTimes(1)
    expect(getSkillDirSpy).toHaveBeenCalledWith('/test/project')
    expect(clearMemoSpy).toHaveBeenCalledTimes(1)
    expect(notifySpy).toHaveBeenCalledTimes(1)
    expect(projectRootSpy).toHaveBeenCalledTimes(1)
    expect(result.type).toBe('text')
    if (result.type === 'text') {
      expect(result.value).toContain('Reloaded:')
      expect(result.value).toContain('2 plugins')
      expect(result.value).toContain('2 skills')
      expect(result.value).toContain('3 plugin commands')
      expect(result.value).toContain('4 agents')
      expect(result.value).toContain('5 hooks')
      expect(result.value).toContain('1 plugin MCP server')
      expect(result.value).toContain('0 plugin LSP servers')
      expect(result.value).not.toContain('during load')
    }
  })

  test('includes plugin errors in summary', async () => {
    spyOn(pluginRefresh, 'refreshActivePlugins').mockResolvedValue({
      ...defaultRefreshResult,
      error_count: 1,
    })
    spyOn(loadSkillsDir, 'clearSkillCaches').mockImplementation(() => {})
    spyOn(loadSkillsDir, 'getSkillDirCommands').mockResolvedValue([])
    spyOn(loadSkillsDir, 'notifySkillsLoaded').mockImplementation(() => {})
    spyOn(state, 'getProjectRoot').mockReturnValue('/test/project')
    spyOn(commands, 'clearCommandMemoizationCaches').mockImplementation(() => {})

    const result = await call('', { setAppState: mock(() => {}) } as any)

    expect(result.type).toBe('text')
    if (result.type === 'text') {
      expect(result.value).toContain('0 skills')
      expect(result.value).toContain('1 error during load')
    }
  })
})
