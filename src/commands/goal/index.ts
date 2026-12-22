import type { Command } from '../../commands.js'

const goal = {
  type: 'local',
  name: 'goal',
  description:
    'Set a completion condition and keep working across turns until it is met',
  argumentHint: '["clear" | <condition>]',
  supportsNonInteractive: true,
  load: () => import('./goal.js'),
} satisfies Command

export default goal
