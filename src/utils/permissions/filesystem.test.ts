import { describe, expect, test } from 'bun:test'
import { homedir } from 'os'
import { join } from 'path'
import {
  checkPathSafetyForAutoEdit,
  DANGEROUS_FILES,
} from './filesystem.js'
import { expandPath } from '../path.js'

function check(path: string) {
  return checkPathSafetyForAutoEdit(path, [expandPath(path)])
}

describe('shell startup file protection', () => {
  test.each(['.zshenv', '.zlogin', '.bash_login'])(
    '%s is in DANGEROUS_FILES and prompts before writing',
    file => {
      expect(DANGEROUS_FILES).toContain(file)
      const result = check(join(homedir(), file))
      expect(result.safe).toBe(false)
    },
  )
})

describe('user git config directory protection', () => {
  const xdg = process.env.XDG_CONFIG_HOME

  test('~/.config/git/config and ~/.config/git/attributes require confirmation', () => {
    delete process.env.XDG_CONFIG_HOME
    try {
      expect(check(join(homedir(), '.config', 'git', 'config')).safe).toBe(
        false,
      )
      expect(check(join(homedir(), '.config', 'git', 'attributes')).safe).toBe(
        false,
      )
      expect(
        check(join(homedir(), '.config', 'GIT', 'config')).safe,
      ).toBe(false)
    } finally {
      if (xdg === undefined) delete process.env.XDG_CONFIG_HOME
      else process.env.XDG_CONFIG_HOME = xdg
    }
  })

  test('$XDG_CONFIG_HOME/git requires confirmation', () => {
    const tmpXdg = '/tmp/xdg-config-test'
    process.env.XDG_CONFIG_HOME = tmpXdg
    try {
      expect(check(join(tmpXdg, 'git', 'config')).safe).toBe(false)
    } finally {
      if (xdg === undefined) delete process.env.XDG_CONFIG_HOME
      else process.env.XDG_CONFIG_HOME = xdg
    }
  })

  test('project-local .config/git is not flagged', () => {
    delete process.env.XDG_CONFIG_HOME
    try {
      // cwd-relative path outside the home-directory git config dir
      expect(
        checkPathSafetyForAutoEdit('/tmp/project/.config/git/config', [
          '/tmp/project/.config/git/config',
        ]).safe,
      ).toBe(true)
    } finally {
      if (xdg === undefined) delete process.env.XDG_CONFIG_HOME
      else process.env.XDG_CONFIG_HOME = xdg
    }
  })
})

describe('normal project files stay auto-editable', () => {
  test('~/project/foo.txt is safe', () => {
    const xdg = process.env.XDG_CONFIG_HOME
    delete process.env.XDG_CONFIG_HOME
    try {
      expect(check(join(homedir(), 'project', 'foo.txt')).safe).toBe(true)
    } finally {
      if (xdg === undefined) delete process.env.XDG_CONFIG_HOME
      else process.env.XDG_CONFIG_HOME = xdg
    }
  })
})
