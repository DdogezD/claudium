import { afterEach, beforeEach, expect, test } from 'bun:test'
import { getEmptyToolPermissionContext } from '../../Tool.js'
import { toolToAPISchema } from '../../utils/api.js'
import {
  getSessionSettingsCache,
  resetSettingsCache,
  setSessionSettingsCache,
} from '../../utils/settings/settingsCache.js'
import { SettingsSchema, type SettingsJson } from '../../utils/settings/types.js'
import { clearToolSchemaCache } from '../../utils/toolSchemaCache.js'
import { EnterPlanModeTool } from './EnterPlanModeTool.js'
import { getEnterPlanModeToolPrompt } from './prompt.js'

const interviewFlag = 'CLAUDE_CODE_PLAN_MODE_INTERVIEW_PHASE'
let restore: () => void

function setPreference(planModePreference?: SettingsJson['planModePreference']): void {
  const settings = SettingsSchema().parse({ planModePreference })
  setSessionSettingsCache({ settings, errors: [] })
}

beforeEach(() => {
  const previousSettings = getSessionSettingsCache()
  const previousEnv = (['USER_TYPE', interviewFlag] as const).map(
    key => [key, process.env[key]] as const,
  )
  process.env.USER_TYPE = 'external'
  process.env[interviewFlag] = '0'
  setPreference()
  restore = () => {
    if (previousSettings) setSessionSettingsCache(previousSettings)
    else resetSettingsCache()
    for (const [key, value] of previousEnv) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }
})

afterEach(() => restore())

test('planModePreference is optional and rejects unknown values', () => {
  expect(SettingsSchema().parse({})).not.toHaveProperty('planModePreference')
  expect(SettingsSchema().safeParse({ planModePreference: 'never' }).success).toBe(false)
})

test('only when needed changes exactly the intended parts of the default prompt', () => {
  const original = getEnterPlanModeToolPrompt()
  setPreference('default')
  expect(getEnterPlanModeToolPrompt()).toBe(original)

  const replacements = [
    [
      "Use this tool proactively when you're about to start a non-trivial implementation task.",
      'Use this tool sparingly.',
    ],
    [
      "**Prefer using EnterPlanMode** for implementation tasks unless they're simple. Use it when ANY of these conditions apply:",
      '**Prefer working without EnterPlanMode.** Use it when the user explicitly requests Plan Mode or asks to review a plan before implementation, or when the approach genuinely needs user sign-off. The conditions below are reasons to consider Plan Mode, not automatic triggers:',
    ],
    [
      'If you would use AskUserQuestion to clarify the approach, use EnterPlanMode instead',
      'If a focused question would clarify the approach, use AskUserQuestion instead',
    ],
    [
      'Only skip EnterPlanMode for simple tasks:',
      'Skip EnterPlanMode in cases like these unless the user explicitly requests it:',
    ],
    ['### GOOD - Use EnterPlanMode:', '### GOOD - Consider EnterPlanMode:'],
    [
      'Affects multiple files, user should approve the approach',
      'Affects multiple files, but that alone does not warrant Plan Mode',
    ],
    [
      "If unsure whether to use it, err on the side of planning - it's better to get alignment upfront than to redo work",
      'If unsure whether to use it, prefer working without Plan Mode',
    ],
  ] as const
  const expected = replacements.reduce((prompt, [before, after]) => {
    expect(prompt).toContain(before)
    return prompt.replace(before, after)
  }, original)

  setPreference('whenNeeded')
  expect(getEnterPlanModeToolPrompt()).toBe(expected)
})

test('both preferences leave the interview workflow gate unchanged', () => {
  for (const value of ['default', 'whenNeeded'] as const) {
    setPreference(value)
    process.env[interviewFlag] = '0'
    expect(getEnterPlanModeToolPrompt()).toContain('## What Happens in Plan Mode')
    process.env[interviewFlag] = '1'
    expect(getEnterPlanModeToolPrompt()).not.toContain('## What Happens in Plan Mode')
  }
})

test('a warm API tool schema follows preference changes in the same session', async () => {
  clearToolSchemaCache()
  const serialize = () => toolToAPISchema(EnterPlanModeTool, {
    getToolPermissionContext: async () => getEmptyToolPermissionContext(),
    tools: [EnterPlanModeTool],
    agents: [],
  })

  try {
    const initial = await serialize()
    expect(initial).toHaveProperty('description', getEnterPlanModeToolPrompt())

    setPreference('whenNeeded')
    expect(await serialize()).toHaveProperty('description', getEnterPlanModeToolPrompt())

    setPreference('default')
    expect(await serialize()).toEqual(initial)
  } finally {
    clearToolSchemaCache()
  }
})
