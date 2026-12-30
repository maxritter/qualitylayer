import { createContext, type ReactNode, useContext } from "react"
import type { TaskCost } from "../../core/cost/labels.ts"
// Old and public pages keep their controls. Only a mounted, ready Now column takes ownership.
export const StepsNowContext = createContext(false)
export const useStepsNow = () => useContext(StepsNowContext)
// A page that draws the needs of the build as cards at its top, where no Now column does: the board
// keeps one quiet line where the slice that waits is, so a need is never on the page twice.
export const NeedsAboveContext = createContext(false)
export const useNeedsAbove = () => useContext(NeedsAboveContext)
/** Supporting human-need context belongs after the step heading, outside the current-turn card. */
export const StepSupportingContext = createContext<ReactNode>(null)
export const useStepSupporting = () => useContext(StepSupportingContext)
/** What the task cost so far, as its page read it; null until it is known. */
export const TaskCostContext = createContext<TaskCost | null>(null)
