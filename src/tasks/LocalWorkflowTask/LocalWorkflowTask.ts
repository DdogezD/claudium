// Background task entry for scripts-based workflows.
//
// A single workflow fans out to multiple subagents; this task state surfaces
// aggregate progress in the footer pill / Shift+Down dialog. The workflow
// engine itself lives outside this module — kill/skip/retry below only mutate
// task state and abort the relevant controllers.

import type { SetAppState, Task, TaskStateBase } from '../../Task.js'
import { updateTaskState } from '../../utils/task/framework.js'

export type LocalWorkflowTaskState = TaskStateBase & {
  type: 'local_workflow'
  /** Display name of the workflow script, if known. */
  workflowName?: string
  /** One-line summary shown in the background task list. */
  summary?: string
  /** Total number of agents the workflow will run. */
  agentCount: number
  /** Prompt that seeded the workflow (surfaced on the SDK task_started event). */
  prompt?: string
  /** Controller for the workflow as a whole. */
  abortController?: AbortController
  /** Per-agent controllers, keyed by agent id. Mutated in place (Map, not Record). */
  agentControllers?: Map<string, AbortController>
  /** Agents the user has skipped and not since retried. */
  skippedAgents?: Set<string>
}

export function isLocalWorkflowTask(
  task: unknown,
): task is LocalWorkflowTaskState {
  return (
    typeof task === 'object' &&
    task !== null &&
    'type' in task &&
    task.type === 'local_workflow'
  )
}

/** Stop the whole workflow: abort it and any in-flight agents. */
export function killWorkflowTask(
  taskId: string,
  setAppState: SetAppState,
): void {
  updateTaskState<LocalWorkflowTaskState>(taskId, setAppState, task => {
    if (task.status !== 'running') return task
    task.abortController?.abort()
    for (const controller of task.agentControllers?.values() ?? []) {
      controller.abort()
    }
    return {
      ...task,
      status: 'killed',
      endTime: Date.now(),
      notified: true,
      abortController: undefined,
    }
  })
}

/** Skip a single agent: abort its controller and record the skip. */
export function skipWorkflowAgent(
  taskId: string,
  agentId: string,
  setAppState: SetAppState,
): void {
  updateTaskState<LocalWorkflowTaskState>(taskId, setAppState, task => {
    if (task.status !== 'running') return task
    task.agentControllers?.get(agentId)?.abort()
    const skipped = new Set(task.skippedAgents ?? [])
    skipped.add(agentId)
    return { ...task, skippedAgents: skipped }
  })
}

/** Re-run a previously skipped agent by clearing it from the skip set. */
export function retryWorkflowAgent(
  taskId: string,
  agentId: string,
  setAppState: SetAppState,
): void {
  updateTaskState<LocalWorkflowTaskState>(taskId, setAppState, task => {
    if (task.status !== 'running' || !task.skippedAgents?.has(agentId)) {
      return task
    }
    const skipped = new Set(task.skippedAgents)
    skipped.delete(agentId)
    return { ...task, skippedAgents: skipped }
  })
}

export const LocalWorkflowTask: Task = {
  name: 'LocalWorkflowTask',
  type: 'local_workflow',

  async kill(taskId, setAppState) {
    killWorkflowTask(taskId, setAppState)
  },
}
