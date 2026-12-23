// Where a waiting task's banner leads: the panel, page or stage in which the person answers.

import type { TaskAttention } from "../../interaction/contracts.ts"
import type { TaskDetail } from "../api.ts"
import { stepView } from "../model.ts"
import { revealNeed } from "../status/need-reveal.ts"

export type AttentionActions = {
  taskId: string
  visibleTask: TaskDetail
  compact: boolean
  outsideTask: boolean
  hasInlineApproval?: boolean
  setPanel?: (panel: "terminal") => void
  onRail: (open: boolean) => void
  showConversation: () => void
  /** Opens a step's page by its view: the Plan's is its file, `implement` and `verify` are their own. */
  openStep: (view: string) => void
  /** Opens the change's diff over the task's page. */
  onReviewChange?: () => void
  onOpenFactoryStage?: (stageId: string, attemptId?: string) => void
  onOpenFactoryReadiness?: (projectId: string, factoryId: string) => void
  onRevealTurn?: () => void
  onStartBuild?: () => void
  onWake?: () => Promise<void>
  /** Continues the task's stopped session; absent while there is none to continue. */
  onResume?: () => Promise<void>
}

/** Opens the place where the person answers. */
export function openTarget(target: TaskAttention["target"], opts: AttentionActions): void {
  switch (target.surface) {
    case "terminal":
      opts.setPanel?.("terminal")
      opts.onRail(true)
      break
    case "conversation":
      opts.showConversation()
      break
    case "verify-review":
      opts.openStep("verify")
      break
    case "change-review":
      opts.onReviewChange?.()
      break
    case "step":
      opts.openStep(target.step === "plan" ? stepView(opts.visibleTask, "plan") : target.step)
      opts.onRevealTurn?.()
      break
    case "need":
      revealNeed(opts.taskId)
      opts.openStep(target.step)
      break
    case "factory-stage":
      opts.onOpenFactoryStage?.(target.stageId, target.attemptId)
      break
    case "factory-readiness":
      opts.onOpenFactoryReadiness?.(target.projectId, target.factoryId)
      break
  }
}
