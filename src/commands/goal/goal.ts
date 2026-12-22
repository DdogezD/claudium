import { getSessionId } from '../../bootstrap/state.js'
import { clearGoal, getGoal, setGoal } from '../../services/goal/goalState.js'
import type { LocalCommandCall } from '../../types/command.js'

const USAGE = 'Usage: /goal <condition>'

export const call: LocalCommandCall = async (args, _context) => {
  const rawArgs = args ?? ''
  const trimmed = rawArgs.trim()
  const sessionId = getSessionId()

  if (rawArgs.length === 0) {
    const goal = getGoal(sessionId)
    if (!goal) {
      return {
        type: 'text',
        value: `No goal set. ${USAGE}`,
      }
    }
    const statusLine = goal.reason
      ? `${goal.status} (${goal.reason})`
      : goal.status
    return {
      type: 'text',
      value: [
        `Goal: ${goal.condition}`,
        `Status: ${statusLine}`,
        `Checks: ${goal.checks}/${goal.maxChecks}`,
        `Turns: ${goal.continuations}`,
      ].join('\n'),
    }
  }

  if (trimmed.length === 0) {
    return {
      type: 'text',
      value: `Goal not set: condition cannot be empty. ${USAGE}`,
    }
  }

  if (trimmed.toLowerCase() === 'clear') {
    const cleared = clearGoal(sessionId)
    return {
      type: 'text',
      value: cleared ? 'Goal cleared.' : 'No goal set.',
    }
  }

  const goal = setGoal(trimmed, { sessionId })
  return {
    type: 'text',
    value: `Goal set: ${goal.condition}`,
  }
}
