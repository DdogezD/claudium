import * as React from 'react'
import { COMMON_HELP_ARGS } from '../../constants/xml.js'
import { useTheme } from '../../ink.js'
import { Settings } from '../../components/Settings/Settings.js'
import type {
  LocalCommandCall,
  LocalCommandResult,
  LocalJSXCommandCall,
  LocalJSXCommandContext,
  LocalJSXCommandOnDone,
} from '../../types/command.js'
import type { ThemeSetting } from '../../utils/theme.js'
import {
  applyConfigShorthandArgs,
  getConfigShorthandHelp,
  type ConfigApplyContext,
  type ConfigShorthandResult,
} from './configSettings.js'

function ApplyConfigAndClose({
  args,
  onDone,
  context,
}: {
  args: string
  onDone: LocalJSXCommandOnDone
  context: LocalJSXCommandContext
}): React.ReactNode {
  const [, setTheme] = useTheme()

  React.useEffect(() => {
    const result = applyConfigShorthandArgs(args, {
      setAppState: context.setAppState,
    })
    for (const theme of result.themeChanges) {
      setTheme(theme)
    }
    onDone(result.output, { display: 'system' })
  }, [])

  return null
}

/**
 * Shared implementation for interactive (local-jsx) and headless (local)
 * invocations. The first argument is the onDone callback for local-jsx
 * commands and the raw args string for local commands.
 */
export async function call(
  onDoneOrArgs: LocalJSXCommandOnDone | string,
  context: LocalJSXCommandContext,
  maybeArgs?: string,
): Promise<React.ReactNode | LocalCommandResult> {
  const isLocalJSX = typeof onDoneOrArgs === 'function'
  const onDone = isLocalJSX
    ? (onDoneOrArgs as LocalJSXCommandOnDone)
    : undefined
  const rawArgs = (isLocalJSX ? maybeArgs : (onDoneOrArgs as string)) ?? ''
  const args = rawArgs.trim()

  if (!args) {
    if (isLocalJSX) {
      return (
        <Settings onClose={onDone!} context={context} defaultTab="Config" />
      )
    }
    return { type: 'text', value: getConfigShorthandHelp() }
  }

  if (COMMON_HELP_ARGS.includes(args)) {
    const help = getConfigShorthandHelp()
    if (isLocalJSX) {
      onDone!(help, { display: 'system' })
      return null
    }
    return { type: 'text', value: help }
  }

  if (isLocalJSX) {
    // Applying settings needs the ThemeProvider setter for live theme updates
    // and runs inside an effect so AppState/onDone are safe side effects.
    return (
      <ApplyConfigAndClose
        args={args}
        onDone={onDone!}
        context={context}
      />
    )
  }

  const applyContext: ConfigApplyContext = {
    setAppState: context.setAppState,
  }
  const result: ConfigShorthandResult = applyConfigShorthandArgs(
    args,
    applyContext,
  )
  return { type: 'text', value: result.output }
}

export const localJSXCall: LocalJSXCommandCall = call as LocalJSXCommandCall
export const localCall: LocalCommandCall = call as LocalCommandCall
