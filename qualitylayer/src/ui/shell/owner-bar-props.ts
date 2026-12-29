import type { ReactNode } from "react"
import type { TaskCost } from "../../core/cost/labels.ts"
import type { TaskSurfaceProps } from "../interaction/props.ts"
import type { Fact } from "./bar-facts.ts"

/** What a task's two rows are given: the task surface, and where the page stands. */
export type OwnerBarProps = TaskSurfaceProps & {
  cost?: TaskCost | null
  /** Brings the closed task list back; absent while it is open. */
  onTaskList?: (() => void) | undefined
  /** The panel on the right; absent where the page has none. */
  panel?: { open: boolean; onToggle: () => void }
  /** An artifact of the task is open: its name, the way back, and its pages. Nothing is decided there. */
  within?: { name: string; back: { label: string; onClick: () => void }; picker?: ReactNode }
  /** Facts beside the ones the page itself says (bar-slots.tsx). */
  facts?: readonly Fact[] | undefined
  /** Beside the decision, before the page's own tools. */
  tools?: ReactNode
  /** At the end of the second row: what moves around in the page. */
  place?: ReactNode
  /** The first part of the ⋯ menu, before the page's own rows. */
  pageMenu?: ReactNode
  viewedStageId?: string | undefined
  viewedAttemptId?: string | undefined
  onJumpToExecutingStage?: (stageId: string, attemptId?: string) => void
}
