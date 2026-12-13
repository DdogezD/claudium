export type ModelCapability = {
  id: string
  max_input_tokens?: number
  max_tokens?: number
}

/**
 * Model capability discovery is ant-only and therefore disabled in external
 * builds. Kept as an exported API for callers that probe for capabilities.
 */
export function getModelCapability(_model: string): ModelCapability | undefined {
  return undefined
}

export async function refreshModelCapabilities(): Promise<void> {}
