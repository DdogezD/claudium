import type { ToolPermissionContext } from '../Tool.js'

/**
 * Get the OCI container ID from within a running container
 */
export const getContainerId = async (): Promise<string | null> => null

/**
 * Logs an event with the current namespace and tool permission context
 */
export async function logPermissionContextForAnts(
  _toolPermissionContext: ToolPermissionContext | null,
  _moment: 'summary' | 'initialization',
): Promise<void> {}
