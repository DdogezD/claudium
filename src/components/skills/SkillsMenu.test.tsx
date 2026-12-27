import { afterEach, beforeEach, expect, mock, test } from 'bun:test'
import fs from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough, Writable } from 'node:stream'
import stripAnsi from 'strip-ansi'
import { type Command } from '../../commands.js'
import { renderSync } from '../../ink/root.js'
import { DEFAULT_BINDINGS } from '../../keybindings/defaultBindings.js'
import { KeybindingProvider } from '../../keybindings/KeybindingContext.js'
import { parseBindings } from '../../keybindings/parser.js'
import type { KeybindingContextName, ParsedKeystroke } from '../../keybindings/types.js'
import { getDisabledSkillNames } from '../../skills/disabledSkills.js'
import { resetSettingsCache } from '../../utils/settings/settingsCache.js'
import { filterSkills, SkillsMenu } from './SkillsMenu.js'

const originalConfigDir = process.env.CLAUDE_CONFIG_DIR
let configRoot: string

beforeEach(() => {
  configRoot = fs.mkdtempSync(join(tmpdir(), 'claudium-skills-menu-'))
  process.env.CLAUDE_CONFIG_DIR = configRoot
  resetSettingsCache()
})

afterEach(() => {
  resetSettingsCache()
  if (originalConfigDir === undefined) {
    delete process.env.CLAUDE_CONFIG_DIR
  } else {
    process.env.CLAUDE_CONFIG_DIR = originalConfigDir
  }
  fs.rmSync(configRoot, { recursive: true, force: true })
})

function makeSkill(overrides: Partial<Command> & { name: string }): Command {
  return {
    type: 'prompt',
    name: overrides.name,
    description: overrides.description ?? `${overrides.name} description`,
    progressMessage: '',
    contentLength: 0,
    source: 'userSettings',
    loadedFrom: 'skills',
    ...overrides,
  } as Command
}

test('filterSkills matches name, description, and argumentHint case-insensitively', () => {
  const skills = [
    makeSkill({ name: 'alpha', description: 'First skill', argumentHint: '<ARG>' }),
    makeSkill({ name: 'beta', description: 'Second skill', argumentHint: '[foo]' }),
    makeSkill({ name: 'gamma', description: 'Alpha helper' }),
  ]

  expect(filterSkills(skills, '')).toBe(skills)
  expect(filterSkills(skills, '   ')).toBe(skills)
  expect(filterSkills(skills, 'ALP').map(s => s.name)).toEqual([
    'alpha',
    'gamma',
  ])
  expect(filterSkills(skills, 'arg').map(s => s.name)).toEqual(['alpha'])
  expect(filterSkills(skills, 'foo').map(s => s.name)).toEqual(['beta'])
  expect(filterSkills(skills, 'second').map(s => s.name)).toEqual(['beta'])
  expect(filterSkills(skills, 'nomatch')).toEqual([])
})

function makeStdout(onChunk: (chunk: string) => void): NodeJS.WriteStream {
  const stdout = new Writable({
    write(chunk, _encoding, done) {
      onChunk(chunk.toString())
      done()
    },
  }) as NodeJS.WriteStream
  stdout.columns = 100
  stdout.rows = 40
  stdout.isTTY = false
  return stdout
}

function makeStdin(): NodeJS.ReadStream {
  const stdin = new PassThrough() as unknown as NodeJS.ReadStream
  const tty = stdin as unknown as {
    isTTY?: boolean
    isRaw?: boolean
    setRawMode?: (raw: boolean) => void
    ref?: () => void
    unref?: () => void
  }
  tty.isTTY = true
  tty.isRaw = false
  tty.setRawMode = (raw: boolean) => {
    tty.isRaw = raw
  }
  tty.ref = () => {}
  tty.unref = () => {}
  return stdin
}

let cleanupFns: Array<() => void> = []

afterEach(() => {
  for (const fn of cleanupFns.splice(0)) fn()
})

function mountSkills(commands: Command[], onExit = mock(() => {})) {
  const bindings = parseBindings(DEFAULT_BINDINGS)
  const pendingChordRef: { current: ParsedKeystroke[] | null } = {
    current: null,
  }
  const handlerRegistryRef = {
    current: new Map(),
  }
  const stdin = makeStdin()
  let latest = ''
  let buffer = ''
  const stdout = makeStdout(chunk => {
    buffer += chunk
  })
  const app = renderSync(
    <KeybindingProvider
      bindings={bindings}
      pendingChordRef={pendingChordRef}
      pendingChord={null}
      setPendingChord={() => {}}
      activeContexts={new Set<KeybindingContextName>()}
      registerActiveContext={() => {}}
      unregisterActiveContext={() => {}}
      handlerRegistryRef={handlerRegistryRef}
    >
      <SkillsMenu commands={commands} onExit={onExit} />
    </KeybindingProvider>,
    {
      stdout,
      stdin,
      patchConsole: false,
      exitOnCtrlC: false,
      onFrame() {
        latest = stripAnsi(buffer)
        buffer = ''
      },
    },
  )
  cleanupFns.push(() => app.unmount())
  return {
    get output(): string {
      return latest
    },
    send(input: string): void {
      stdin.write(input)
    },
    onExit,
  }
}

async function waitFor(
  predicate: () => boolean,
  timeoutMs = 1500,
): Promise<void> {
  const start = Date.now()
  while (!predicate()) {
    if (Date.now() - start > timeoutMs) {
      throw new Error('Timed out waiting for render')
    }
    await new Promise(resolve => setTimeout(resolve, 10))
  }
}

const sampleCommands = [
  makeSkill({
    name: 'deploy',
    description: 'Deploy application',
    argumentHint: '<env>',
  }),
  makeSkill({ name: 'review', description: 'Review a pull request' }),
]

test('SkillsMenu renders all groups when no filter is set', async () => {
  const menu = mountSkills(sampleCommands)
  await waitFor(() => menu.output.includes('deploy'))
  expect(menu.output).toContain('deploy')
  expect(menu.output).toContain('review')
  expect(menu.output).toContain('User skills')
  expect(menu.output).toContain('2 skills')
})

test('SkillsMenu filters skills as the user types and handles backspace', async () => {
  const menu = mountSkills(sampleCommands)
  await waitFor(() => menu.output.includes('deploy'))

  menu.send('deploy')
  await waitFor(
    () =>
      menu.output.includes('Filter: deploy') &&
      !menu.output.includes('review'),
  )
  expect(menu.output).toContain('deploy')

  menu.send('\x7f\x7f\x7f\x7f\x7f\x7f')
  await waitFor(
    () =>
      menu.output.includes('Filter: Type') &&
      menu.output.includes('review'),
  )
  expect(menu.output).toContain('deploy')
})

test('SkillsMenu escape cancels and calls onExit', async () => {
  const menu = mountSkills(sampleCommands)
  await waitFor(() => menu.output.includes('deploy'))

  menu.send('\x1b')
  await waitFor(() => menu.onExit.mock.calls.length > 0)
  expect(menu.onExit).toHaveBeenCalledWith('Skills dialog dismissed', {
    display: 'system',
  })
})

test('SkillsMenu Enter opens actions and Load now emits the slash command', async () => {
  const menu = mountSkills(sampleCommands, mock(() => {}))
  await waitFor(() => menu.output.includes('deploy'))

  // deploy is selected by default (alphabetical within group)
  menu.send('\r')
  await waitFor(() => menu.output.includes('Load now'))
  expect(menu.output).toContain('Disable skill')
  expect(menu.output).toContain('Delete skill')

  menu.send('\r')
  await waitFor(() => menu.onExit.mock.calls.length > 0)
  expect(menu.onExit).toHaveBeenCalledWith(undefined, {
    display: 'skip',
    nextInput: '/deploy',
    submitNextInput: true,
  })
})

test('SkillsMenu toggles disabled state and marks the row', async () => {
  const menu = mountSkills(sampleCommands)
  await waitFor(() => menu.output.includes('deploy'))

  menu.send('\r')
  await waitFor(() => menu.output.includes('Disable skill'))
  // Move down to Disable skill then confirm
  menu.send('\x1b[B')
  await waitFor(() => menu.output.includes('❯ Disable skill'))
  menu.send('\r')
  await waitFor(() => menu.output.includes('Disabled skill deploy'))

  expect(getDisabledSkillNames()).toEqual(['deploy'])
  const saved = JSON.parse(
    fs.readFileSync(join(configRoot, 'settings.json'), 'utf8'),
  )
  expect(saved.disabledSkills).toEqual(['deploy'])

  // Enable is now the available action
  await waitFor(() => menu.output.includes('Enable skill'))

  // Back to list: the skill row shows the disabled marker
  menu.send('\x1b')
  await waitFor(
    () => menu.output.includes('Skills') && menu.output.includes('disabled'),
  )
})

test('SkillsMenu delete confirmation removes a file-backed skill', async () => {
  const skillDir = join(configRoot, 'skills', 'deploy')
  fs.mkdirSync(skillDir, { recursive: true })
  const skillFile = join(skillDir, 'SKILL.md')
  fs.writeFileSync(
    skillFile,
    '---\nname: deploy\ndescription: Deploy app\n---\nBody\n',
  )
  const deletable = makeSkill({
    name: 'deploy',
    description: 'Deploy application',
    filePath: skillFile,
  })
  const menu = mountSkills([deletable])
  await waitFor(() => menu.output.includes('deploy'))

  menu.send('\r')
  await waitFor(() => menu.output.includes('Delete skill'))
  // Load now -> Disable skill -> Delete skill
  menu.send('\x1b[B')
  await waitFor(() => menu.output.includes('❯ Disable skill'))
  menu.send('\x1b[B')
  await waitFor(() => menu.output.includes('❯ Delete skill'))
  menu.send('\r')
  await waitFor(() => menu.output.includes('Are you sure you want to delete'))

  menu.send('\r')
  await waitFor(() => !fs.existsSync(skillDir))
  expect(menu.output).toContain('Deleted skill deploy')
})
