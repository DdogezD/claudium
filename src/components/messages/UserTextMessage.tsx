import { feature } from 'bun:bundle'
import type { TextBlockParam } from '@anthropic-ai/sdk/resources/index.mjs'
import * as React from 'react'
import { NO_CONTENT_MESSAGE } from '../../constants/messages.js'
import {
  CHANNEL_TAG,
  COMMAND_MESSAGE_TAG,
  LOCAL_COMMAND_CAVEAT_TAG,
  TASK_NOTIFICATION_TAG,
  TEAMMATE_MESSAGE_TAG,
} from '../../constants/xml.js'
import { isAgentSwarmsEnabled } from '../../utils/agentSwarmsEnabled.js'
import {
  INTERRUPT_MESSAGE,
  INTERRUPT_MESSAGE_FOR_TOOL_USE,
  stripSystemReminders,
} from '../../utils/messages.js'
import { InterruptedByUser } from '../InterruptedByUser.js'
import { MessageResponse } from '../MessageResponse.js'
import { UserAgentNotificationMessage } from './UserAgentNotificationMessage.js'
import { UserBashInputMessage } from './UserBashInputMessage.js'
import { UserBashOutputMessage } from './UserBashOutputMessage.js'
import { UserCommandMessage } from './UserCommandMessage.js'
import { UserLocalCommandOutputMessage } from './UserLocalCommandOutputMessage.js'
import { UserMemoryInputMessage } from './UserMemoryInputMessage.js'
import { UserPlanMessage } from './UserPlanMessage.js'
import { UserPromptMessage } from './UserPromptMessage.js'
import { UserResourceUpdateMessage } from './UserResourceUpdateMessage.js'
import { UserTeammateMessage } from './UserTeammateMessage.js'

type Props = {
  addMargin: boolean
  param: TextBlockParam
  verbose: boolean
  planContent?: string
  isTranscriptMode?: boolean
  timestamp?: string
}

export function UserTextMessage({
  addMargin,
  param,
  verbose,
  planContent,
  isTranscriptMode,
  timestamp,
}: Props): React.ReactNode {
  // Plan to implement message (cleared context flow). Checked before text
  // routing so the plan renders even when the underlying prompt is empty.
  if (planContent) {
    return <UserPlanMessage addMargin={addMargin} planContent={planContent} />
  }

  // <system-reminder> blocks are prepended for Claude's context (memory
  // updates, hook output) and must not affect tag routing or leak into the
  // rendered prompt text.
  const text = stripSystemReminders(param.text)
  if (text.trim() === NO_CONTENT_MESSAGE || text === '') {
    return null
  }
  const strippedParam = text === param.text ? param : { ...param, text }

  // Hide synthetic caveat messages (should be filtered by isMeta, this is defensive)
  if (text.includes(`<${LOCAL_COMMAND_CAVEAT_TAG}>`)) {
    return null
  }

  // Show bash output
  if (
    text.startsWith('<bash-stdout') ||
    text.startsWith('<bash-stderr')
  ) {
    return <UserBashOutputMessage content={text} verbose={verbose} />
  }

  // Show command output
  if (
    text.startsWith('<local-command-stdout') ||
    text.startsWith('<local-command-stderr')
  ) {
    return <UserLocalCommandOutputMessage content={text} />
  }

  // Handle interruption messages specially
  if (
    text === INTERRUPT_MESSAGE ||
    text === INTERRUPT_MESSAGE_FOR_TOOL_USE
  ) {
    return (
      <MessageResponse height={1}>
        <InterruptedByUser />
      </MessageResponse>
    )
  }

  // Bash inputs!
  if (text.includes('<bash-input>')) {
    return <UserBashInputMessage addMargin={addMargin} param={strippedParam} />
  }

  // Slash commands/
  if (text.includes(`<${COMMAND_MESSAGE_TAG}>`)) {
    return <UserCommandMessage addMargin={addMargin} param={strippedParam} />
  }

  if (text.includes('<user-memory-input>')) {
    return <UserMemoryInputMessage addMargin={addMargin} text={text} />
  }

  // Teammate messages - only check when swarms enabled
  if (
    isAgentSwarmsEnabled() &&
    text.includes(`<${TEAMMATE_MESSAGE_TAG}`)
  ) {
    return (
      <UserTeammateMessage
        addMargin={addMargin}
        param={strippedParam}
        isTranscriptMode={isTranscriptMode}
      />
    )
  }

  // Task notifications (agent completions, bash completions, etc.)
  if (text.includes(`<${TASK_NOTIFICATION_TAG}`)) {
    return (
      <UserAgentNotificationMessage addMargin={addMargin} param={strippedParam} />
    )
  }

  // MCP resource and polling update notifications
  if (
    text.includes('<mcp-resource-update') ||
    text.includes('<mcp-polling-update')
  ) {
    return (
      <UserResourceUpdateMessage addMargin={addMargin} param={strippedParam} />
    )
  }

  // Inbound channel message (MCP server push).
  if (feature('KAIROS_CHANNELS')) {
    if (text.includes(`<${CHANNEL_TAG} source="`)) {
      /* eslint-disable @typescript-eslint/no-require-imports */
      const { UserChannelMessage } =
        require('./UserChannelMessage.js') as typeof import('./UserChannelMessage.js')
      /* eslint-enable @typescript-eslint/no-require-imports */
      return <UserChannelMessage addMargin={addMargin} param={strippedParam} />
    }
  }

  // Plain user prompt
  return (
    <UserPromptMessage
      addMargin={addMargin}
      param={strippedParam}
      isTranscriptMode={isTranscriptMode}
      timestamp={timestamp}
    />
  )
}
