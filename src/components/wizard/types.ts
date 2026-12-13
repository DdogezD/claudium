/**
 * Wizard type definitions.
 *
 * Derived from WizardProvider / useWizard and the new-agent-creation consumers.
 */

import type { ComponentType, Dispatch, ReactNode, SetStateAction } from 'react'

/**
 * Shared wizard state and navigation API exposed through WizardContext.
 * `T` is the shape of the data collected across steps.
 */
export type WizardContextValue<T extends Record<string, unknown>> = {
  /** Index of the currently rendered step. */
  currentStepIndex: number
  /** Total number of steps in the wizard. */
  totalSteps: number
  /** Accumulated wizard data. */
  wizardData: T
  /** Replace the wizard data wholesale. */
  setWizardData: Dispatch<SetStateAction<T>>
  /** Shallow-merge a partial update into the wizard data. */
  updateWizardData: (updates: Partial<T>) => void
  /** Advance to the next step, or complete the wizard on the last step. */
  goNext: () => void
  /** Go back one step (or cancel if on the first step). */
  goBack: () => void
  /** Jump directly to a given step index. */
  goToStep: (index: number) => void
  /** Cancel the wizard and invoke onCancel. */
  cancel: () => void
  /** Optional wizard title shown by WizardDialogLayout. */
  title?: string
  /** Whether to render the "n/m" step counter. */
  showStepCounter?: boolean
}

/**
 * A single step rendered by the wizard. Steps receive no props; they read and
 * mutate wizard state through `useWizard()`.
 */
export type WizardStepComponent<T extends Record<string, unknown>> = ComponentType<{
  wizardData?: T
}>

/**
 * Props accepted by WizardProvider.
 */
export type WizardProviderProps<T extends Record<string, unknown>> = {
  /** Ordered list of step components. */
  steps: WizardStepComponent<T>[]
  /** Initial wizard data (defaults to an empty object). */
  initialData?: T
  /** Called once when the wizard completes. */
  onComplete: (data: T) => void | Promise<void>
  /** Called when the wizard is cancelled. */
  onCancel?: () => void
  /** Optional custom content; defaults to rendering the current step. */
  children?: ReactNode
  /** Optional wizard title. */
  title?: string
  /** Whether to show the step counter (defaults to true). */
  showStepCounter?: boolean
}
