import * as React from 'react';
import { TasksDialog } from '../../components/tasks/TasksDialog.js';
import type { LocalJSXCommandOnDone } from '../../types/command.js';
export async function call(onDone: LocalJSXCommandOnDone): Promise<React.ReactNode> {
  return <TasksDialog onDone={onDone} />;
}
