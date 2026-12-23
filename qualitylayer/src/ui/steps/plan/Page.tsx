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
import { stagePage } from "../../../core/factory/page-schema.ts"
import { resolvePlanLayout } from "../../../core/factory/plan-sections.ts"
import { livenessOf } from "../../../core/live/liveness.ts"
import type { ComponentIntent } from "../../../factory-contracts.ts"
import type { TaskDetail } from "../../api.ts"
import { LiveComponent } from "../../components-protocol/index.ts"
import { approvesOutside } from "../../outside.ts"
import { metaLine } from "../../step-page/bands/Gist.tsx"
import { besideData, OutlineSections } from "../../step-page/page/OutlinePage.tsx"
import { jumpTo, type OutlinedPage, StepPage } from "../../step-page/StepPage.tsx"
import { bodyOf, writtenSection } from "../../step-page/sections.ts"
import type { ItemCard } from "../../step-page/state.ts"
import { StageMemoryPill } from "../factory/StageMemoryPill.tsx"
import { ownPageProps, SkippedPageNote, useChange } from "../own-page.tsx"
import type { StepPageProps } from "../page-props.ts"
import { IntakeRow } from "../small-change-parts.tsx"
import { stageTitle } from "../stage-title.tsx"
import { planParts, standardPlanSection } from "./outline.tsx"
import { PlanPart } from "./Pictures.tsx"
import { PlainFolderVisuals } from "./PlainFolderVisuals.tsx"
import { PlanRevisionPanel, PlanRevisionToggle, usePlanRevisions } from "./PlanRevisionDiff.tsx"
import { acceptanceOf, interfaceOf, planMeta, reviewMeta, reviewOf } from "./plan-model.ts"
import {
  applyFactoryPlanOrder,
  BESIDE_PAGE,
  NoDoneMeansPart,
  PlanBelow,
  planGist,
  planViews,
} from "./views.tsx"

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

export function PlanStepPage(props: StepPageProps) {
  const { task, document, sections, state, mode, live, api, reload } = props
  const { viewedStageId, approvalActive, onOpenMemory } = props
  const planStage = useMemo(() => {
    const run = task.factoryRun
    if (!run) return undefined
    const stages = run.pinnedSpec.blueprint.stages
    if (viewedStageId && stages[viewedStageId]?.surface === "plan") return stages[viewedStageId]
    return Object.values(stages).find((s) => s.surface === "plan")
  }, [task.factoryRun, viewedStageId])

  const page = useMemo(() => (planStage ? stagePage(planStage) : null), [planStage])
  const change = useChange(props, page)
  // A page already holds the sections a factory adds without one (page-schema.ts).
  const planEdits = page === null ? planStage?.planSections : undefined
  const resolvedLayout = useMemo(() => {
    if (!planEdits || planEdits.length === 0) return null
    return resolvePlanLayout({
      taskType: task.type === "bugfix" ? "bugfix" : "feature",
      edits: planEdits,
      verifyProvesAcceptance: true,
    })
  }, [planEdits, task.type])

  // Render any attached component sections whose title didn't appear as a Markdown heading directly
  // so no component output is ever dropped.
  const renderedSlugs = new Set(sections?.sections.map((s) => headingSlug(s.title)))
  const onPage = new Set(task.pageBlocks?.map(({ view }) => view.component))
  const standaloneComponents = (task.componentSections ?? []).filter(
    (comp) => !renderedSlugs.has(headingSlug(comp.title)) && !onPage.has(comp.component),
  )

  // Its data under a heading of the agent's own: drawn once, as the block, never as code in a fold too.
  const onlyData = ({ markdown }: { markdown: string }) =>
    standaloneComponents.some(({ component }) =>
      new RegExp(`^\`\`\`ql-data (component=)?${component}\\s*$`, "m").test(markdown),
    ) && besideData(bodyOf(markdown)).trim() === ""

  // Run browser-safe resolvePlanLayout BEFORE prioritizePlanSections so ql/standard stays 100% unchanged
  // while x-qualitylayer.sections (add / component / move / omit) apply cleanly.
  const orderedSections =
    sections === null
      ? null
      : {
          ...sections,
          sections: applyFactoryPlanOrder(
            sections.sections.filter((section) => !onlyData(section)),
            resolvedLayout,
            planEdits,
          ),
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

  const titleOfArtifact = (name: string) => {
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
  }
  const interfaceItems = interfaceOf(sectionOf("Interface")?.markdown ?? "", titleOfArtifact)
  // A page may keep its screens under any heading; Done means names them from there.
  const shownItems =
    page === null
      ? interfaceItems
      : all.flatMap(({ markdown }) =>
          /<!--\s*ql:artifact\b/.test(markdown) ? interfaceOf(markdown, titleOfArtifact) : [],
        )
  const baseGist = planGist(
    planMetaLine(task, state, sectionOf("Reviews")?.markdown),
    page === null
      ? sectionOf
      : (title) => (title === "Success measure" ? undefined : sectionOf(title)),
    task.required,
    state,
    acceptanceOf(sectionOf("Done means")?.markdown ?? "", shownItems).points.length,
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
    // On a page First release stands where the outline puts it, never beside Scope.
    sectionOf: page === null ? sectionOf : () => undefined,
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

  // An answered Plan call reopens as the question layout asks it again (Undo), while the Plan is open.
  const reopen =
    acts !== undefined && approve?.phase === "open"
      ? (card: ItemCard) => acts.answer(card.id, null)
      : undefined
  const reviewRun = task.helpers.find((helper) => helper.id === "review-plan")
  const reviewRunning = reviewRun && reviewRun.state === "running"
  const reviewsOpen = reviewRunning === true || (approve?.locked ?? null) !== null

  const siblingVisuals =
    api !== undefined && page === null ? (
      <PlainFolderVisuals
        api={api}
        taskId={task.id}
        documents={task.files.map((entry) => entry.name)}
        hasInterfaceSection={sectionOf("Interface") !== undefined}
        hasDiagramsSection={sectionOf("Diagrams") !== undefined}
      />
    ) : null
  const plannerWorking =
    open && !!task.live?.signals && livenessOf(task.live.signals, Date.now()).state === "working"

  const held = new Set(page?.entries.map(({ part, title }) => part?.title ?? title))
  const outline: OutlinedPage | null =
    page === null
      ? null
      : {
          wide: page.wide,
          compact: page.compact,
          holds: (title) => held.has(title),
          draw: (ctxOf) => (
            <OutlineSections
              {...ownPageProps(props, page, change, handleComponentIntent)}
              part={planParts({
                sectionOf,
                state,
                taskId: task.id,
                summaryAfter: gist.summaryAfter,
                bug: task.type === "bugfix",
                interfaceItems: shownItems,
                intakeRow,
                commenting: open ? live : undefined,
                reopen,
                reviewsOpen,
                reviewRunning,
                plannerWorking,
                writing: approve?.phase === "writing",
              })}
              standard={(title) => {
                const ctx = ctxOf(title)
                return ctx && standardPlanSection(views, ctx, { mode, live: acts, taskId: task.id })
              }}
              writing={approve?.phase === "writing"}
              markdownOf={(title) => writtenSection(ctxOf(title)?.doc.markdown)}
              {...where}
            />
          ),
        }
  const besidePage = (title: string) => (held.has(title) ? undefined : sectionOf(title))
  const beforeCore = (
    <>
      <SkippedPageNote task={task} surface="plan" />
      {revPanel}
      {siblingVisuals}
      {page === null && all.length > 0 && sectionOf("Done means") === undefined ? (
        <NoDoneMeansPart />
      ) : null}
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
      gist={{
        ...gist,
        title: stageTitle(task, "plan"),
        ...(outline === null ? {} : { bullets: undefined, summaryAfter: undefined }),
      }}
      beforeCore={beforeCore}
      summaryIcon={ListIcon}
      sections={sections === null ? undefined : outline === null ? views : BESIDE_PAGE}
      outline={sections === null ? null : outline}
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
              sections={all.filter(({ title }) => !held.has(title))}
              sectionOf={besidePage}
              taskId={task.id}
              file={document.file}
              reopen={reopen}
              reviewsOpen={reviewsOpen}
              reviewRunning={reviewRunning}
              plannerWorking={plannerWorking}
              where={where}
            />
          </>
        )
      }
    />
  )
}
