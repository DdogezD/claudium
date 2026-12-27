import type { Command } from '../../commands.js'

const skills = {
  type: 'local-jsx',
  name: 'skills',
  description: 'Manage skills: load, disable, or delete',
  load: () => import('./skills.js'),
} satisfies Command

export default skills
