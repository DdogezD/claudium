import type { Command } from '../../commands.js'

const memory: Command = {
  type: 'local-jsx',
  name: 'memory',
  description: 'Edit Claudium memory files',
  load: () => import('./memory.js'),
}

export default memory
