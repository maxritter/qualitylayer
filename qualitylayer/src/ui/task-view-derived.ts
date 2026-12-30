import type { TurnSnapshot } from "../interaction/contracts.ts"
import type { Api, TaskDetail } from "./api.ts"
import {
  additionsOf,
  agentInfo,
  defaultDoc,
  fileOf,
  stageTabs,
  stepView,
  viewedStep,
} from "./model.ts"
import type { StepDocument } from "./step-page/document.ts"
import { stepBefore } from "./steps/StepQuiet.tsx"

type DocContent = Awaited<ReturnType<Api["doc"]>>

/** The older page of a Plan whose items the App reads from its file. */
const showsPlanPage = (task: TaskDetail, view: string, stepDoc: StepDocument | null): boolean =>
  stepDoc === null &&
  view === fileOf(task, "plan") &&
  (task.items ?? []).some(
    (item) => item.step === "plan" && !(item.kind === "finding" && item.state === "settled"),
  )

export function deriveTaskViewState(opts: {
  task: TaskDetail
  view: string
  isDoc: boolean
  stepDoc: StepDocument | null
  contentData: DocContent | null
  tabTurn: TurnSnapshot | null
}) {
  const { task, view, isDoc, stepDoc, contentData, tabTurn } = opts
  const tabs = stageTabs(task, Date.now(), tabTurn)
  const documentRead = isDoc && contentData !== null
  const unopened = documentRead
    ? undefined
    : tabs.find((tab) => tab.step === viewedStep(view) && !tab.enabled)
  const writingStep = viewedStep(view)
  const writingBefore = writingStep === null ? null : stepBefore(writingStep)
  const writingQuiet =
    unopened !== undefined && unopened.tone === "live" && writingStep !== null
      ? {
          step: writingStep,
          back:
            writingBefore === null
              ? null
              : { label: writingBefore.label, to: stepView(task, writingBefore.id) },
        }
      : null
  const additions = additionsOf(task)
  const agent = agentInfo(task.session?.agent)
  const closed = task.stage === "shipped" || task.stage === "abandoned"
  const backTab =
    tabs.find((t) => t.step === viewedStep(view)) ?? tabs.find((t) => t.key === defaultDoc(task))
  return {
    tabs,
    unopened,
    writingStep,
    writingBefore,
    writingQuiet,
    additions,
    agent,
    closed,
    backTab,
    planPage: showsPlanPage(task, view, stepDoc),
  }
}

export type DerivedTaskViewState = ReturnType<typeof deriveTaskViewState>
