// What every step page receives, the same for each step, so a slice that owns one step's
// folder (`steps/<step>/Page.tsx`) changes that folder and nothing else.

import type { StageAttemptRecord } from "../../factory-contracts.ts"
import type { Api, DocSections, TaskDetail } from "../api.ts"
import type { StepDocument } from "../step-page/document.ts"
import type { StepLive } from "../step-page/live.ts"
import type { Mode, StepState } from "../step-page/state.ts"

export type StepPageProps = {
  task: TaskDetail
  /** The step's document cut at its `ql:` markers, as the existing step page draws it. */
  document: StepDocument
  /** The same document cut into sections with their `show` and `writer`; null while it loads. */
  sections: DocSections | null
  /** What needs the person on this step, and the answers picked and not sent yet. */
  state: StepState
  mode: Mode
  /** What the page can do; only in live mode. */
  live: StepLive | undefined
  /** For a page that reads more than the task (Review's walkthrough and its diffs); absent in tests. */
  api?: Api
  /** Read the task again after the page changed something it holds (a line comment). */
  reload?: () => void
  /** Viewed factory stage id (strictly separate from executing stage). */
  viewedStageId?: string
  /** Viewed factory attempt id (strictly separate from executing attempt). */
  viewedAttemptId?: string
  /** True while a human gate approval dialog/confirmation is active: unmounts Tier 2 frames to Tier 1 fallback. */
  approvalActive?: boolean
  onSelectAttempt?: (attemptId: string) => void
  onOpenMemory?: () => void
  onInspectSession?: (sessionId: string) => void
  onRecoverCheck?: (
    action: NonNullable<StageAttemptRecord["recoveryAction"]>["action"],
    stepId?: string,
  ) => void
}
