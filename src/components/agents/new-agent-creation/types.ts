// Shared state accumulated across the Create Agent wizard steps.
// Each step reads and shallow-merges a subset of these fields through
// useWizard<AgentWizardData>().updateWizardData().

import type { CustomAgentDefinition } from '../../../tools/AgentTool/loadAgentsDir.js'
import type { AgentMemoryScope } from '../../../tools/AgentTool/agentMemory.js'
import type { SettingSource } from '../../../utils/settings/constants.js'

/**
 * Result of the AI generation step (see components/agents/generateAgent.ts).
 */
export type GeneratedAgentConfig = {
  /** Suggested agent identifier (the agentType). */
  identifier: string
  /** One-line description of when this agent should be used. */
  whenToUse: string
  /** Generated system prompt. */
  systemPrompt: string
}

/**
 * Data collected by the new-agent wizard.
 *
 * - LocationStep  → location
 * - MethodStep    → method, wasGenerated
 * - GenerateStep  → generationPrompt, isGenerating, generatedAgent, agentType,
 *                   whenToUse, systemPrompt
 * - TypeStep      → agentType
 * - PromptStep    → systemPrompt
 * - DescriptionStep → whenToUse
 * - ToolsStep     → selectedTools
 * - ModelStep     → selectedModel, selectedModelContext, selectedModelEffort
 * - ColorStep     → selectedColor, finalAgent
 * - MemoryStep    → selectedMemory, finalAgent
 */
export type AgentWizardData = {
  /** Where the agent file is written (project vs user settings). */
  location?: SettingSource
  /** Whether the user chose to generate or configure manually. */
  method?: 'generate' | 'manual'
  /** True when the agent was AI-generated rather than hand-written. */
  wasGenerated?: boolean
  /** Prompt the user typed to drive generation. */
  generationPrompt?: string
  /** Whether generation is currently in flight. */
  isGenerating?: boolean
  /** Unique agent identifier. */
  agentType?: string
  /** System prompt stored on the agent. */
  systemPrompt?: string
  /** Short description of when the agent should be used. */
  whenToUse?: string
  /** Raw result of AI generation, if any. */
  generatedAgent?: GeneratedAgentConfig
  /** Selected tool names; undefined means "all tools". */
  selectedTools?: string[]
  /** Selected model id. */
  selectedModel?: string
  /** Context window override for the selected model. */
  selectedModelContext?: number
  /** Reasoning effort for the selected model. */
  selectedModelEffort?: string
  /** Selected background color name. */
  selectedColor?: string
  /** Selected persistent memory scope. */
  selectedMemory?: AgentMemoryScope
  /** Fully assembled agent definition, built at the color/memory steps. */
  finalAgent?: CustomAgentDefinition
}
