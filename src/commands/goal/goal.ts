import { getSessionId } from '../../bootstrap/state.js'
import {
  clearGoal,
  getGoal,
  getGoalDisplayText,
  goalKindLabel,
  resumeGoal,
  setGoal,
} from '../../services/goal/goalState.js'
import type { LocalCommandCall } from '../../types/command.js'

const USAGE = 'Usage: /goal [clear | resume | <condition>]'

export function buildGoalKickoffPrompt(condition: string): string {
  return `A session-scoped Stop hook is now active with condition: "${condition}". Briefly acknowledge the goal, then immediately start (or continue) working toward it — treat the condition itself as your directive and do not pause to ask the user what to do. The hook will block stopping until the condition holds. It auto-clears once the condition is met — do not tell the user to run \`/goal clear\` after success; that's only for clearing a goal early.`
}

function buildResumePrompt(displayText: string): string {
  return `The session goal was resumed: "${displayText}". Continue working toward it — treat the goal as your directive and do not pause to ask the user what to do. The hook will block stopping until it is met.`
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
    const noun = goalKindLabel(goal)
    const statusLine = goal.reason
      ? `${goal.status} (${goal.reason})`
      : goal.status
    return {
      type: 'text',
      value: [
        `${noun === 'plan' ? 'Plan' : 'Goal'}: ${getGoalDisplayText(goal)}`,
        `Status: ${statusLine}`,
        `Checks: ${goal.checks}/${goal.maxChecks}`,
      ].join('\n'),
    }
  }

  if (trimmed.length === 0) {
    return {
      type: 'text',
      value: `Goal not set: condition cannot be empty. ${USAGE}`,
    }
  }

  const lower = trimmed.toLowerCase()

  if (lower === 'clear') {
    const cleared = clearGoal(sessionId)
    return {
      type: 'text',
      value: cleared ? 'Goal cleared.' : 'No goal set.',
    }
  }

  if (lower === 'resume') {
    const current = getGoal(sessionId)
    if (!current) {
      return { type: 'text', value: `No goal set. ${USAGE}` }
    }
    if (current.status !== 'paused') {
      return { type: 'text', value: `Goal is not paused (${current.status}).` }
    }
    const resumed = resumeGoal(sessionId)
    if (!resumed) {
      return { type: 'text', value: `No goal set. ${USAGE}` }
    }
    return {
      type: 'query',
      value: `Goal resumed: ${getGoalDisplayText(resumed)}`,
      prompt: buildResumePrompt(getGoalDisplayText(resumed)),
    }
  }

  const goal = setGoal(trimmed, { sessionId })
  return {
    type: 'query',
    value: `Goal set: ${goal.condition}`,
    prompt: buildGoalKickoffPrompt(goal.condition),
  }
}
