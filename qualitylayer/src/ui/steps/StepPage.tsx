// A task's step page: the entry for the three step pages and v16 custom factory stage surfaces.
// Each step draws from its own folder, so slices that own different steps never edit the same file.

import type { FlowStepId } from "../../core/flow.ts"
import { OriginalPlan } from "../adoption/AdoptedPages.tsx"
import { LazyFactoryStageRouter } from "./factory/LazyFactoryStageRouter.tsx"
import { OnSliceReceipts } from "./factory/OnSliceReceipts.tsx"
import { ImplementStepPage } from "./implement/Page.tsx"
import type { StepPageProps } from "./page-props.ts"
import { PlanStepPage } from "./plan/Page.tsx"
import { VerifyStepPage } from "./verify/Page.tsx"

const PAGES: Record<FlowStepId, (props: StepPageProps) => React.ReactNode> = {
  plan: PlanStepPage,
  implement: ImplementStepPage,
  verify: VerifyStepPage,
}

export function StepPage(props: StepPageProps) {
  const factoryRun = props.task.factoryRun
  if (factoryRun && props.viewedStageId) {
    const stageDef = factoryRun.pinnedSpec.blueprint.stages[props.viewedStageId]
    if (
      stageDef &&
      (stageDef.surface === "checks" ||
        stageDef.surface === "reviews" ||
        stageDef.surface === "stage")
    ) {
      return (
        <LazyFactoryStageRouter
          task={props.task}
          run={factoryRun}
          stageId={props.viewedStageId}
          attemptId={props.viewedAttemptId}
          theme={props.live?.theme === "dark" ? "dark" : "light"}
          approvalActive={props.approvalActive}
          onSelectAttempt={props.onSelectAttempt}
          onInspectSession={props.onInspectSession}
          onRecover={props.onRecoverCheck}
          api={props.api}
          onOpenMemory={props.onOpenMemory}
        />
      )
    }
  }

  const step = props.document.step
  const Page = PAGES[step]
  // A task started from the person's plan: the Plan (the agreement that maps the original) ends with
  // the original itself, read-only.
  if (step === "plan" && props.task.original)
    return (
      <>
        <Page {...props} />
        <OriginalPlan task={props.task} api={props.api} agreement={props.document.markdown} />
      </>
    )
  if (step === "implement" && factoryRun) {
    const sliceRecords = factoryRun.attempts
      .filter((attempt) => attempt.surface === "build")
      .flatMap((attempt) => attempt.checkRecords ?? [])
      .filter((record) => record.point === "slice")
    if (sliceRecords.length > 0) {
      return (
        <>
          <Page {...props} />
          <OnSliceReceipts records={sliceRecords} />
        </>
      )
    }
  }
  return <Page {...props} />
}
