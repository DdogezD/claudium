import { expect, test } from 'bun:test'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  ANTHROPIC_SKILLS_MARKETPLACE_NAME,
  ANTHROPIC_SKILLS_MARKETPLACE_SOURCE,
  isOfficialMarketplace,
  OFFICIAL_MARKETPLACE_NAME,
  OFFICIAL_MARKETPLACE_SOURCE,
} from './officialMarketplace.js'

const pluginsName = OFFICIAL_MARKETPLACE_NAME
const skillsName = ANTHROPIC_SKILLS_MARKETPLACE_NAME

function modulePath(relative: string): string {
  return JSON.stringify(fileURLToPath(new URL(relative, import.meta.url)))
}

function manifest(name: string) {
  return { name, owner: { name: 'Fixture' }, plugins: [] }
}

test('only the built-in marketplace name and source pairs are official', () => {
  expect(isOfficialMarketplace(pluginsName, OFFICIAL_MARKETPLACE_SOURCE)).toBe(true)
  expect(isOfficialMarketplace(skillsName, ANTHROPIC_SKILLS_MARKETPLACE_SOURCE)).toBe(true)
  expect(isOfficialMarketplace(pluginsName, ANTHROPIC_SKILLS_MARKETPLACE_SOURCE)).toBe(false)
  expect(isOfficialMarketplace(pluginsName, { ...OFFICIAL_MARKETPLACE_SOURCE, ref: 'custom' })).toBe(false)
  expect(isOfficialMarketplace(skillsName, { ...ANTHROPIC_SKILLS_MARKETPLACE_SOURCE, path: './other.json' })).toBe(false)
  expect(isOfficialMarketplace('community-skills', ANTHROPIC_SKILLS_MARKETPLACE_SOURCE)).toBe(false)
})

test('settings cannot replace bundled sources or confer an official badge', async () => {
  const root = await mkdtemp(join(tmpdir(), 'claudium-official-marketplace-'))
  try {
    const config = join(root, 'config')
    const plugins = join(config, 'plugins')
    const addDir = join(root, 'additional')
    const bundledCache = join(plugins, 'marketplaces', pluginsName)
    const mirror = join(root, 'mirror')
    for (const dir of [bundledCache, mirror]) {
      await mkdir(join(dir, '.claude-plugin'), { recursive: true })
    }
    const officialManifest = manifest(pluginsName)
    const marketplacePath = join(bundledCache, '.claude-plugin', 'marketplace.json')
    await writeFile(marketplacePath, JSON.stringify(officialManifest))
    await writeFile(join(mirror, '.claude-plugin', 'marketplace.json'), JSON.stringify(manifest(skillsName)))

    const mirrorSource = { source: 'directory', path: mirror }
    const otherSource = { source: 'github', repo: 'fixture/community-skills' }
    await writeFile(join(config, 'settings.json'), JSON.stringify({ extraKnownMarketplaces: {
      [pluginsName]: { source: mirrorSource, autoUpdate: false },
      'community-skills': { source: otherSource },
    } }))
    await mkdir(join(addDir, '.claude'), { recursive: true })
    await writeFile(join(addDir, '.claude', 'settings.json'), JSON.stringify({ extraKnownMarketplaces: {
      [skillsName]: { source: mirrorSource, autoUpdate: true },
      'community-skills': { source: mirrorSource },
    } }))

    const lastUpdated = '2026-01-01T00:00:00Z'
    const registry = {
      [pluginsName]: { source: OFFICIAL_MARKETPLACE_SOURCE, installLocation: bundledCache, lastUpdated },
      [skillsName]: { source: mirrorSource, installLocation: mirror, lastUpdated },
    }
    await writeFile(join(plugins, 'known_marketplaces.json'), JSON.stringify(registry))

    const result = Bun.spawnSync([
      process.execPath, '--eval',
      `import axios from ${JSON.stringify(import.meta.resolve('axios'))};
       import { setAdditionalDirectoriesForClaudeMd } from ${modulePath('../../bootstrap/state.ts')};
       import { addMarketplaceSource, getDeclaredMarketplaces, getMarketplacesCacheDir, loadKnownMarketplacesConfig } from ${modulePath('./marketplaceManager.ts')};
       import { loadMarketplacesWithGracefulDegradation } from ${modulePath('./marketplaceHelpers.ts')};
       import { readFile, readdir } from 'node:fs/promises';
       setAdditionalDirectoriesForClaudeMd([${JSON.stringify(addDir)}]);
       const declared = getDeclaredMarketplaces();
       const { marketplaces, failures } = await loadMarketplacesWithGracefulDegradation(await loadKnownMarketplacesConfig());
       axios.get = async () => ({ data: ${JSON.stringify(officialManifest)} });
       let rejection;
       try {
         await addMarketplaceSource({ source: 'url', url: 'https://marketplace.example.invalid/marketplace.json' });
       } catch (error) {
         rejection = error.message;
       }
       console.log(JSON.stringify({ declared, failures, badges: Object.fromEntries(marketplaces.map(row => [row.name, row.isOfficial])),
         rejection, registry: await loadKnownMarketplacesConfig(),
         cache: await readdir(getMarketplacesCacheDir()),
         manifest: JSON.parse(await readFile(${JSON.stringify(marketplacePath)}, 'utf8')) }));`,
    ], {
      cwd: root,
      env: { HOME: root, PATH: process.env.PATH, CLAUDE_CONFIG_DIR: config },
      stdout: 'pipe',
      stderr: 'pipe',
      timeout: 5_000,
    })
    expect(result.exitCode, result.stderr.toString()).toBe(0)
    const actual = JSON.parse(result.stdout.toString())
    expect(actual.declared[pluginsName]).toEqual({ source: OFFICIAL_MARKETPLACE_SOURCE, sourceIsFallback: true, autoUpdate: false })
    expect(actual.declared[skillsName]).toEqual({ source: ANTHROPIC_SKILLS_MARKETPLACE_SOURCE, sourceIsFallback: true, autoUpdate: true })
    expect(actual.declared['community-skills']).toEqual({ source: otherSource })
    expect(actual.failures).toEqual([])
    expect(actual.badges).toEqual({ [pluginsName]: true, [skillsName]: false })
    expect(actual.rejection).toContain('reserved for its bundled Anthropic source')
    expect(actual.registry).toEqual(registry)
    expect(actual.cache).toEqual([pluginsName])
    expect(actual.manifest).toEqual(officialManifest)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
