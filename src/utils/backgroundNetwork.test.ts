import { afterAll, beforeEach, describe, expect, test } from 'bun:test'
import fs from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { isBackgroundNetworkEnabled } from './backgroundNetwork.js'
import { getAutoUpdaterDisabledReason, isAutoUpdaterDisabled } from './config.js'
import { resetSettingsCache } from './settings/settingsCache.js'

const root = fs.mkdtempSync(join(tmpdir(), 'claudium-bg-network-'))
const originalConfigDir = process.env.CLAUDE_CONFIG_DIR
const originalDisable = process.env.CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC

beforeEach(() => {
  process.env.CLAUDE_CONFIG_DIR = root
  delete process.env.CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC
  fs.writeFileSync(join(root, 'settings.json'), '{}')
  resetSettingsCache()
})

afterAll(() => {
  resetSettingsCache()
  if (originalConfigDir === undefined) delete process.env.CLAUDE_CONFIG_DIR
  else process.env.CLAUDE_CONFIG_DIR = originalConfigDir
  if (originalDisable === undefined) {
    delete process.env.CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC
  } else {
    process.env.CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC = originalDisable
  }
  fs.rmSync(root, { recursive: true, force: true })
})

describe('backgroundNetwork opt-in', () => {
  test('is off by default and only enabled when settings set it to true', () => {
    expect(isBackgroundNetworkEnabled()).toBe(false)

    fs.writeFileSync(
      join(root, 'settings.json'),
      JSON.stringify({ backgroundNetwork: true }),
    )
    resetSettingsCache()
    expect(isBackgroundNetworkEnabled()).toBe(true)
  })

  test('CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC overrides the opt-in', () => {
    fs.writeFileSync(
      join(root, 'settings.json'),
      JSON.stringify({ backgroundNetwork: true }),
    )
    resetSettingsCache()
    process.env.CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC = '1'
    expect(isBackgroundNetworkEnabled()).toBe(false)
  })

  test('the auto-updater is disabled by default with a backgroundNetwork reason', async () => {
    const { enableConfigs } = await import('./config.js')
    enableConfigs()
    expect(isAutoUpdaterDisabled()).toBe(true)
    expect(getAutoUpdaterDisabledReason()).toEqual({ type: 'backgroundNetwork' })

    fs.writeFileSync(
      join(root, 'settings.json'),
      JSON.stringify({ backgroundNetwork: true }),
    )
    resetSettingsCache()
    expect(getAutoUpdaterDisabledReason()?.type).not.toBe('backgroundNetwork')
  })
})
