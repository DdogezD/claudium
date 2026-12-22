import { describe, expect, test } from 'bun:test'
import {
  firstRawToken,
  hasBackgroundJobOperator,
  hasErrorActionBreak,
  hasUnsafeActionPreferenceArgs,
  rawFragmentTokenSuffixes,
  scanBackgroundJobOperators,
  splitRawCommandFragments,
  stripInvocationPrefix,
} from './rawCommandGuards.js'

describe('scanBackgroundJobOperators', () => {
  test('detects trailing background operator', () => {
    expect(scanBackgroundJobOperators('Get-ChildItem &')).toEqual({
      background: true,
      hasInvocationOperator: false,
    })
    expect(
      scanBackgroundJobOperators('Start-Sleep 10 & Get-Process'),
    ).toEqual({ background: true, hasInvocationOperator: false })
  })

  test('distinguishes call operator from background operator', () => {
    expect(scanBackgroundJobOperators("& 'Write-Output' hi")).toEqual({
      background: false,
      hasInvocationOperator: true,
    })
    expect(scanBackgroundJobOperators('& $job &')).toEqual({
      background: true,
      hasInvocationOperator: true,
    })
    expect(scanBackgroundJobOperators('Get-ChildItem; & cmd')).toEqual({
      background: false,
      hasInvocationOperator: true,
    })
    expect(scanBackgroundJobOperators('Get-ChildItem | & cmd')).toEqual({
      background: false,
      hasInvocationOperator: true,
    })
    expect(scanBackgroundJobOperators('(& cmd)')).toEqual({
      background: false,
      hasInvocationOperator: true,
    })
  })

  test('detects background after parenthesized or braced pipeline', () => {
    expect(scanBackgroundJobOperators('(Get-ChildItem) &')).toEqual({
      background: true,
      hasInvocationOperator: false,
    })
    expect(scanBackgroundJobOperators('{ Get-ChildItem } &')).toEqual({
      background: true,
      hasInvocationOperator: false,
    })
  })

  test('ignores && pipeline chain operator and redirections', () => {
    expect(hasBackgroundJobOperator('a && b')).toBe(false)
    expect(hasBackgroundJobOperator('Get-ChildItem && More')).toBe(false)
    expect(hasBackgroundJobOperator('Get-ChildItem 2>&1')).toBe(false)
    expect(hasBackgroundJobOperator('Get-ChildItem *>&1')).toBe(false)
  })

  test('ignores ampersands inside single/double quotes and here-strings', () => {
    expect(hasBackgroundJobOperator("Write-Output 'a & b'")).toBe(false)
    expect(hasBackgroundJobOperator('Write-Output "a `& b"')).toBe(false)
    expect(hasBackgroundJobOperator("Write-Output 'it''s & fine'")).toBe(
      false,
    )
    expect(hasBackgroundJobOperator("@'\n&\n'@")).toBe(false)
    expect(hasBackgroundJobOperator('@"\n&\n"@')).toBe(false)
  })

  test('ignores ampersands inside line and block comments', () => {
    expect(hasBackgroundJobOperator('Get-ChildItem # comment &')).toBe(false)
    expect(
      hasBackgroundJobOperator('Get-ChildItem # comment &\nGet-Process'),
    ).toBe(false)
    expect(hasBackgroundJobOperator('Get-ChildItem #&\nls')).toBe(false)
    expect(hasBackgroundJobOperator('<# & #> Get-ChildItem')).toBe(false)
    expect(hasBackgroundJobOperator('<# & #> Get-ChildItem &')).toBe(true)
  })

  test('detects background before trailing comment', () => {
    expect(hasBackgroundJobOperator('Get-ChildItem & # trailing')).toBe(true)
  })
})

describe('hasErrorActionBreak', () => {
  test.each([
    'Get-Item x -ErrorAction Break',
    'Get-Item x -erroraction break',
    'Get-Item x -ErrorAction:Break',
    "Get-Item x -ErrorAction 'Break'",
    'Get-Item x -ErrorAction "Break"',
    'Get-Item x -ErrorAction:"Break"',
    'Get-Item x \u2013ErrorAction Break',
    'Get-Item x \u2014ErrorAction Break',
    'Get-Item x -ErrorA Break',
    'Get-Item x -ea Break',
    'Get-Item x -WarningAction Break',
    'Get-Item x -InformationAction Break',
    'Get-Item x -ProgressAction Break',
  ])('detects %s', command => {
    expect(hasErrorActionBreak(command)).toBe(true)
  })

  test.each([
    'Get-Item x -ErrorAction SilentlyContinue',
    'Get-Item x -ErrorAction Stop',
    'Get-Item x -ErrorAction Ignore',
    'Get-Content -Path Break',
    "Write-Output 'Break'",
    'Get-Item x # -ErrorAction Break',
    'Get-Item x -ErrorAction',
    'Get-Item x -ErrorAction; Break',
  ])('does not flag %s', command => {
    expect(hasErrorActionBreak(command)).toBe(false)
  })
})

describe('hasUnsafeActionPreferenceArgs', () => {
  test.each([
    [['-ErrorAction', 'Break']],
    [['-ErrorAction:Break']],
    [['-ea', 'break']],
    [['-WarningAction', 'Inquire']],
    [['-ErrorAction', 'Inquire']],
    [['\u2013ErrorAction', 'Break']],
    [['-ErrorA', 'Break']],
    [['-e', 'Break']],
    [['-er', 'Break']],
  ])('rejects %j', args => {
    expect(hasUnsafeActionPreferenceArgs(args)).toBe(true)
  })

  test.each([
    [['-ErrorAction', 'SilentlyContinue']],
    [['-ErrorAction', 'Stop']],
    [['-ErrorAction', 'Ignore']],
    [['-ErrorAction', 'Continue']],
    [['-ErrorAction', '0']],
    [['-ErrorAction', '1']],
    [['-ErrorAction', '2']],
    [['-ErrorAction', '4']],
    [['-Path', 'foo']],
    [['-ErrorAction', '']],
  ])('accepts %j', args => {
    expect(hasUnsafeActionPreferenceArgs(args)).toBe(false)
  })
})

describe('raw fragment helpers', () => {
  test('strips comments, joins continuations and splits separators', () => {
    expect(
      splitRawCommandFragments(
        '<# x #> Get-Process; Invoke-Ex`pression evil | Out-Null\n`\nls',
      ),
    ).toEqual(['Get-Process', 'Invoke-Expression evil', 'Out-Null', 'ls'])
  })

  test('produces token suffixes with quote-stripped first token', () => {
    expect(rawFragmentTokenSuffixes("& 'iex' evil")).toEqual([
      "& 'iex' evil",
      'iex evil',
      'evil',
    ])
  })

  test('extracts first raw token and strips invocation prefix', () => {
    expect(firstRawToken('  "Get-Process" foo')).toBe('Get-Process')
    expect(firstRawToken("& 'iex' x")).toBe('&')
    expect(stripInvocationPrefix('& Invoke-Expression evil')).toBe(
      'Invoke-Expression evil',
    )
    expect(stripInvocationPrefix('. ./script.ps1')).toBe('./script.ps1')
    expect(stripInvocationPrefix('Get-Process')).toBe('Get-Process')
  })
})
