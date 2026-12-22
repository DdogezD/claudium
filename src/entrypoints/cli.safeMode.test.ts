import { expect, test } from 'bun:test'
import fs from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const cli = fileURLToPath(new URL('./cli.tsx', import.meta.url))

test('--safe-mode sets safe-mode env before main and never sets CLAUDE_CODE_SIMPLE', () => {
  const root = fs.mkdtempSync(join(tmpdir(), 'claudium-cli-safe-mode-'))
  try {
    const preload = join(root, 'preload.ts')
    fs.writeFileSync(
      preload,
      `(globalThis as any).MACRO = { VERSION: '0.0.0-test', RELEASE_CHANNEL: 'test' };
process.on('exit', () => {
  console.log('SAFE_ENV=' + JSON.stringify({
    safe: process.env.CLAUDE_CODE_SAFE_MODE ?? null,
    simple: process.env.CLAUDE_CODE_SIMPLE ?? null,
    mds: process.env.CLAUDE_CODE_DISABLE_CLAUDE_MDS ?? null,
    mem: process.env.CLAUDE_CODE_DISABLE_AUTO_MEMORY ?? null,
  }));
});`,
    )

    const result = Bun.spawnSync(
      [process.execPath, '--preload', preload, cli, '--safe-mode', '--help'],
      {
        cwd: root,
        env: {
          HOME: root,
          PATH: process.env.PATH,
          CLAUDE_CONFIG_DIR: join(root, 'config'),
        },
        stdout: 'pipe',
        stderr: 'pipe',
        timeout: 20_000,
      },
    )

    expect(result.exitCode, result.stderr.toString()).toBe(0)
    expect(result.stdout.toString()).toContain('--safe-mode')
    const line = result.stdout
      .toString()
      .split('\n')
      .find(entry => entry.startsWith('SAFE_ENV='))
    expect(line).toBeDefined()
    expect(JSON.parse(line!.slice('SAFE_ENV='.length))).toEqual({
      safe: '1',
      simple: null,
      mds: '1',
      mem: '1',
    })
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
})
