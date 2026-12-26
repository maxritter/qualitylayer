import type { TaskCost } from "../../core/cost/labels.ts"
import type { TaskSurfaceProps } from "../interaction/props.ts"

/** What the task header is given: the task surface, and where the page stands. */
export type OwnerBarProps = TaskSurfaceProps & {
  cost?: TaskCost | null
  actions?: boolean
  /** False while an artifact is open: its tools take the header's room. */
  factory?: boolean
  /** False while a task's artifact is open: the artifact's own bar stands under the header, with no step track. */
  track?: boolean
  viewedStageId?: string
  viewedAttemptId?: string
  onJumpToExecutingStage?: (stageId: string, attemptId?: string) => void
  onOpenFactory?: (factoryId: string) => void
}
