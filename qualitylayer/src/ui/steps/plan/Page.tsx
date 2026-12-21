// The Plan step's page of a task: the decided design the person approves before any code. It draws
// what a person can see or act on first (Workflow model: Plan): the header with one size chip and the
// Summary as bullets, Done means as numbered rows that open to the steps that prove each point, Scope
// as two columns, the Diagrams and the Interface as tabs, and every other section as the document
// writes it (Problem, Approach, Rollout ...); then one group of folds (Decided with you, Decisions made
// for you, Prerequisites, Reviews), the Technical part of closed folds for engineers and the file row
// that opens the whole file in the Reader. A bug's Done means shows each step's Before the fix and
// After the fix. While a Your call is open the question layout takes the page; the approval stays in
// the shared header. The parts themselves are in views.tsx.

import { LayersIcon, ListIcon } from "lucide-react"
import { useMemo, useState } from "react"
import { headingSlug } from "../../../core/docs/anchor.ts"
import { resolvePlanLayout } from "../../../core/factory/plan-sections.ts"
import { livenessOf } from "../../../core/live/liveness.ts"
import type { ComponentIntent } from "../../../factory-contracts.ts"
import type { TaskDetail } from "../../api.ts"
import { LiveComponent } from "../../components-protocol/index.ts"
import { approvesOutside } from "../../outside.ts"
import { metaLine } from "../../step-page/bands/Gist.tsx"
import { jumpTo, StepPage } from "../../step-page/StepPage.tsx"
import { bodyOf } from "../../step-page/sections.ts"
import type { ItemCard } from "../../step-page/state.ts"
import { StageMemoryPill } from "../factory/StageMemoryPill.tsx"
import type { StepPageProps } from "../page-props.ts"
import { IntakeRow } from "../small-change-parts.tsx"
import { PlanPart } from "./Pictures.tsx"
import { PlainFolderVisuals } from "./PlainFolderVisuals.tsx"
import { PlanRevisionPanel, PlanRevisionToggle, usePlanRevisions } from "./PlanRevisionDiff.tsx"
import { acceptanceOf, interfaceOf, planMeta, reviewMeta, reviewOf } from "./plan-model.ts"
import { applyFactoryPlanOrder, PlanBelow, planGist, planViews } from "./views.tsx"

/** The header's meta line: bug fix, where the Plan stands (or a handback), the review. */
function planMetaLine(
  task: TaskDetail,
  state: StepPageProps["state"],
  reviews: string | undefined,
): string {
  const approve = state.plan?.approve
  const review = task.helpers.find((helper) => helper.id === "review-plan")
  const callsLeft = Object.values(state.plan?.asking ?? {}).filter(
    (card) => card.state === "open",
  ).length
  const where =
    task.handedBack !== undefined
      ? "handed back without a Plan"
      : planMeta({
          phase: approve?.phase ?? "writing",
          locked: approve?.locked ?? null,
          folding: approve?.folding,
          reviewState: review?.state,
          callsLeft,
          decision: approve?.decided?.decision,
          at: approve?.decided?.at,
          outside: approvesOutside(task),
          approvedBy: task.gate?.by === "outside" ? task.gate.outside : undefined,
        })
  const reviewView = reviews !== undefined ? reviewOf(bodyOf(reviews)) : null
  return metaLine(
    task.type === "bugfix" ? "bug fix" : undefined,
    where,
    task.gate?.reviewInputUnknown === true
      ? undefined
      : (reviewMeta(reviewView, task.gate?.reviewedBefore === true) ?? undefined),
  )
}

export function PlanStepPage({
  task,
  document,
  sections,
  state,
  mode,
  live,
  api,
  reload,
  viewedStageId,
  approvalActive,
  onOpenMemory,
}: StepPageProps) {
  const planStage = useMemo(() => {
    const run = task.factoryRun
    if (!run) return undefined
    const stages = run.pinnedSpec.blueprint.stages
    if (viewedStageId && stages[viewedStageId]?.surface === "plan") return stages[viewedStageId]
    return Object.values(stages).find((s) => s.surface === "plan")
  }, [task.factoryRun, viewedStageId])

  const planEdits = planStage?.planSections
  const resolvedLayout = useMemo(() => {
    if (!planEdits || planEdits.length === 0) return null
    return resolvePlanLayout({
      taskType: task.type === "bugfix" ? "bugfix" : "feature",
      edits: planEdits,
      verifyProvesAcceptance: true,
    })
  }, [planEdits, task.type])

  // Run browser-safe resolvePlanLayout BEFORE prioritizePlanSections so ql/standard stays 100% unchanged
  // while x-qualitylayer.sections (add / component / move / omit) apply cleanly.
  const orderedSections =
    sections === null
      ? null
      : {
          ...sections,
          sections: applyFactoryPlanOrder(sections.sections, resolvedLayout, planEdits),
        }
  const all = orderedSections?.sections ?? []
  const sectionOf = (title: string) => all.find((s) => s.title === title)
  const acts = mode === "live" ? live : undefined
  const approve = state.plan?.approve
  const where = { state, mode, live: acts }
  const open = mode === "live" && !state.closed
  const componentTheme: "light" | "dark" = live?.theme === "dark" ? "dark" : "light"
  const handleComponentIntent = (intent: ComponentIntent) => {
    if (intent.intent === "open-file") {
      acts?.open(intent.path)
    } else if (intent.intent === "open-anchor") {
      jumpTo(`bd-sec-${intent.anchor}`)
    } else if (intent.intent === "stage-feedback-note") {
      acts?.askAbout?.(intent.text, globalThis.document?.body)
    }
  }

  const [comparingRev, setComparingRev] = useState(false)
  const revisions = usePlanRevisions(api, task.id, document.markdown, mode === "live")

  const interfaceItems = interfaceOf(sectionOf("Interface")?.markdown ?? "", (name) => {
    const map = state.plan?.artifacts
    if (!map) return undefined
    const file = name.split("#")[0] ?? name
    const base = file.split("/").pop() ?? file
    return (
      map[name]?.title ??
      map[file]?.title ??
      map[`artifacts/${base}`]?.title ??
      map[base]?.title ??
      Object.values(map).find((entry) => entry.file === file || entry.file?.endsWith(`/${base}`))
        ?.title
    )
  })
  const baseGist = planGist(
    planMetaLine(task, state, sectionOf("Reviews")?.markdown),
    sectionOf,
    task.required,
    acceptanceOf(sectionOf("Done means")?.markdown ?? "", interfaceItems).points.length,
  )
  const memoryPill =
    mode === "live" ? (
      <StageMemoryPill
        task={task}
        stageId={planStage?.id ?? "plan"}
        api={api}
        onOpenMemory={onOpenMemory}
      />
    ) : null
  const revAction =
    revisions?.previous != null ? (
      <PlanRevisionToggle
        history={revisions}
        comparing={comparingRev}
        onToggle={() => setComparingRev((on) => !on)}
      />
    ) : undefined
  const gistActions =
    memoryPill !== null || revAction !== undefined ? (
      <>
        {memoryPill}
        {revAction}
      </>
    ) : undefined
  const gist = {
    ...baseGist,
    ...(gistActions !== undefined ? { actions: gistActions } : {}),
  }
  const revPanel =
    comparingRev && revisions?.previous != null ? (
      <PlanRevisionPanel
        key="plan-revision-panel"
        history={revisions}
        currentMarkdown={document.markdown}
        comparing={comparingRev}
      />
    ) : null

  // The one quiet row that says how the task runs stands before Done means, while the choice is real.
  const intakeRow =
    open && task.intake != null && task.handedBack === undefined ? (
      <IntakeRow
        key={`${task.intake.pick}:${task.intake.chosen}`}
        intake={task.intake}
        taskId={task.id}
        api={api}
        reload={reload}
      />
    ) : null

  const componentScope = task.factoryRun
    ? { projectId: task.factoryRun.projectId, checkoutId: task.factoryRun.checkoutId }
    : undefined
  const factoryRunId = task.factoryRun?.runId

  const views = planViews({
    taskId: task.id,
    bug: task.type === "bugfix",
    sectionOf,
    where,
    commenting: open ? live : undefined,
    interfaceItems,
    intakeRow,
    planEdits,
    componentSections: task.componentSections,
    componentScope,
    factoryRunId,
    theme: componentTheme,
    approvalActive,
    onComponentIntent: handleComponentIntent,
  })

  // Render any attached component sections whose title didn't appear as a Markdown heading directly
  // so no component output is ever dropped.
  const renderedSlugs = new Set(all.map((s) => headingSlug(s.title)))
  const standaloneComponents = (task.componentSections ?? []).filter(
    (comp) => !renderedSlugs.has(headingSlug(comp.title)),
  )

  // An answered Plan call reopens as the question layout asks it again (Undo), while the Plan is open.
  const reopen =
    acts !== undefined && approve?.phase === "open"
      ? (card: ItemCard) => acts.answer(card.id, null)
      : undefined
  const reviewsOpen =
    task.helpers.find((helper) => helper.id === "review-plan")?.state === "running" ||
    (approve?.locked ?? null) !== null

  const siblingVisuals =
    api !== undefined ? (
      <PlainFolderVisuals
        api={api}
        taskId={task.id}
        documents={task.files.map((entry) => entry.name)}
        hasInterfaceSection={sectionOf("Interface") !== undefined}
        hasDiagramsSection={sectionOf("Diagrams") !== undefined}
      />
    ) : null
  const beforeCore = (
    <>
      {revPanel}
      {siblingVisuals}
    </>
  )

  return (
    <StepPage
      document={document}
      cut={orderedSections}
      taskId={task.id}
      state={state}
      mode={mode}
      live={live}
      gist={gist}
      beforeCore={beforeCore}
      summaryIcon={ListIcon}
      sections={sections === null ? undefined : views}
      more={
        sections === null ? null : (
          <>
            {standaloneComponents.map((comp) => (
              <div
                key={`${comp.component}:${comp.componentDigest}`}
                className="bd-sec"
                data-testid="plan-component-section"
              >
                <PlanPart title={comp.title} icon={LayersIcon}>
                  <LiveComponent
                    section={comp}
                    theme={componentTheme}
                    approvalActive={approvalActive}
                    onIntent={handleComponentIntent}
                    componentKind="plan-block"
                    scope={componentScope}
                    runId={factoryRunId}
                  />
                </PlanPart>
              </div>
            ))}
            <PlanBelow
              sections={all}
              sectionOf={sectionOf}
              taskId={task.id}
              file={document.file}
              reopen={reopen}
              reviewsOpen={reviewsOpen}
              plannerWorking={
                open &&
                !!task.live?.signals &&
                livenessOf(task.live.signals, Date.now()).state === "working"
              }
              where={where}
            />
          </>
        )
      }
    />
  )
}
