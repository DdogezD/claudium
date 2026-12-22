import { getSessionId } from '../../bootstrap/state.js'
import { clearGoal, getGoal, setGoal } from '../../services/goal/goalState.js'
import type { LocalCommandCall } from '../../types/command.js'

const USAGE = 'Usage: /goal <condition>'

export function buildGoalKickoffPrompt(condition: string): string {
  return `A session-scoped Stop hook is now active with condition: "${condition}". Briefly acknowledge the goal, then immediately start (or continue) working toward it — treat the condition itself as your directive and do not pause to ask the user what to do. The hook will block stopping until the condition holds. It auto-clears once the condition is met — do not tell the user to run \`/goal clear\` after success; that's only for clearing a goal early.`
}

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
    type: 'query',
    value: `Goal set: ${goal.condition}`,
    prompt: buildGoalKickoffPrompt(goal.condition),
  }
}
