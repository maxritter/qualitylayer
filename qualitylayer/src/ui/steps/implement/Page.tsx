// The Implement step's page of a task: the build as it runs, at a glance. The header says how far it
// is (tasks and slices done, the task in work; a failing check is the agents' to fix and is not shown); the slices are
// the page (every one open for a small build, the one in work for a large one); what the agents
// decided and the limits they could not remove follow. The working record, the checks included, is
// the agents' file, which the Reader lists. The person's move is never here except the agent's own
// card (the build to start, or a stopped session).

import { SplitIcon } from "lucide-react"
import { useMemo } from "react"
import { pageOf } from "../../../core/factory/page-schema.ts"
import { shellStatus } from "../../../core/interaction-shell/status.ts"
import { agentName } from "../../../core/live/liveness.ts"
import { STOPPED_LABEL } from "../../../core/run/contracts.ts"
import { buildsNextLine } from "../../outside.ts"
import { AgentTurn } from "../../shell/AgentTurn.tsx"
import { Bands } from "../../step-page/bands/Bands.tsx"
import { FoldedGroup } from "../../step-page/bands/FoldedGroup.tsx"
import { metaLine } from "../../step-page/bands/Gist.tsx"
import { YourMove } from "../../step-page/bands/YourMove.tsx"
import { AddedSections, OutlineSections } from "../../step-page/page/OutlinePage.tsx"
import { StepTools } from "../../step-page/StepTools.tsx"
import { writtenSection } from "../../step-page/sections.ts"
import { useSteadyStep } from "../../step-page/steady.ts"
import { stripHtmlComments } from "../../step-page/strip-comments.ts"
import { stepTitleOf } from "../../step-page/titles.ts"
import { useStepSupporting, useStepsNow } from "../context.ts"
import { ownPageProps, SkippedPageNote, useChange } from "../own-page.tsx"
import type { StepPageProps } from "../page-props.ts"
import { TechnicalFold, TechnicalPart } from "../plan/Technical.tsx"
import { readableBuild, restingBuild, stepIsWorking } from "../readiness.ts"
import { StepQuiet, stoppedWords } from "../StepQuiet.tsx"
import { stageTitle } from "../stage-title.tsx"
import { buildTiming } from "../summary-facts.ts"
import { agentCardShows } from "./agent-card.ts"
import { decisionRowOf, limitsOf } from "./Changes.tsx"
import { ReadRow } from "./heads.tsx"
import { buildParts, DecisionsFold, LimitsFold, SlicesSection } from "./parts.tsx"
import { headerOf } from "./progress.ts"

/** An agent's name in the page's words; one the App does not know is the person's own agent. */
const nameOf = (agent: string) =>
  agent === "other" || agent === "" ? "your agent" : agentName(agent)

/** Implement's Technical part: how the build shaped the code, one closed fold (Workflow model: Implement). */
const PROGRAM_DESIGN = [{ title: "Program design", icon: SplitIcon }] as const

function implementMetaText(
  timing: ReturnType<typeof buildTiming>,
  task: StepPageProps["task"],
  built: boolean,
  activeBuild: boolean,
  stopped: boolean,
): string {
  const work =
    stopped && !built && task.stage === "implement"
      ? STOPPED_LABEL
      : activeBuild
        ? "Building"
        : undefined
  const nextTitle = stepTitleOf(task.stage)
  const started =
    timing?.built !== undefined
      ? timing.built
      : timing !== null
        ? metaLine(work, `started ${timing.started}`, undefined)
        : (work ??
          buildsNextLine(task.start, nameOf, task.gate?.decided) ??
          "the build has not started")
  const next =
    built && nextTitle !== null && task.stage !== "implement" ? `now in ${nextTitle}` : undefined
  return metaLine(started, timing?.elapsed, next)
}

function implementYourMove(
  task: StepPageProps["task"],
  mode: StepPageProps["mode"],
  inNow: boolean,
  live: StepPageProps["live"],
) {
  if (mode !== "live") return null
  const agentCard =
    !inNow && live !== undefined && agentCardShows(task) ? (
      <AgentTurn
        task={task}
        onCopy={live.copy}
        view="implement"
        {...(live.onOpenAgent !== undefined ? { onOpenAgent: live.onOpenAgent } : {})}
      />
    ) : null
  const commitReview = live?.commitReview
  if (!commitReview) return agentCard
  return (
    <>
      {commitReview}
      {agentCard}
    </>
  )
}

export function ImplementStepPage(props: StepPageProps) {
  const { task, document: incoming, sections: incomingSections, state, mode, live } = props
  const page = useMemo(() => pageOf(task.factoryRun, "build"), [task.factoryRun])
  const change = useChange(props, page)
  const inNow = useStepsNow()
  const supporting = useStepSupporting()
  const readable = readableBuild(state.implement)
  const whole = (task.pages?.find((page) => page.step === "implement")?.problems.length ?? 0) === 0
  const steady = useSteadyStep(
    `${task.id}:implement`,
    { document: incoming, view: readable.view },
    incomingSections,
    readable.complete && whole,
  )
  const { document } = steady.doc
  const sections = steady.sections
  const working = mode !== "live" || stepIsWorking(task, state.at)
  const stopped = shellStatus(task, state.at).state === "stopped"
  const view = working ? steady.doc.view : restingBuild(steady.doc.view, stopped)
  const summary = document.markers.find((m) => m.name === "summary")?.fallback ?? ""
  const timing = buildTiming(summary)
  // Beside the count, the cards the agents work on now: only a live page reads them, never a share.
  const header = headerOf(
    view,
    mode === "live" ? task.live?.progress?.underWay : undefined,
    mode === "live",
  )
  const limitsText = document.markers.find((m) => m.name === "limits")?.fallback ?? ""
  const limits = useMemo(() => limitsOf(limitsText), [limitsText])
  const limitsRecorded = (whole || steady.held) && stripHtmlComments(limitsText).trim() !== ""
  const decisions = useMemo(
    () => (view?.decisions ?? []).map((d, index) => decisionRowOf(d, index)),
    [view?.decisions],
  )
  // The agent's own card (stopped, or the build to start) where no Now column draws it.
  const card = implementYourMove(task, mode, inNow, live)
  const built = view?.slices.every((s) => s.status === "done") === true
  const activeBuild =
    !built &&
    (view?.slices.some((s) => s.status === "run" || s.status === "done") === true ||
      view?.now !== undefined ||
      (mode === "live" && (task.live?.progress?.underWay ?? 0) > 0))
  const liveActs = mode === "live" ? live : undefined
  const where = { state, mode, live: liveActs }
  const written = sections?.sections ?? []
  const sectionOf = (title: string) => written.find((section) => section.title === title)

  if ((view?.slices.length ?? 0) === 0 && decisions.length === 0 && mode !== "plain")
    return (
      <>
        {task.stopped === undefined ? <YourMove>{card}</YourMove> : null}
        {supporting}
        <StepQuiet
          step="implement"
          kind={working ? "writing" : "draft"}
          {...stoppedWords(task)}
          activity={state.activity}
          back={null}
        />
      </>
    )

  return (
    <div
      className="sp-page sp-enter"
      data-testid="step-page"
      data-mode={mode}
      data-step="implement"
      data-wide={page?.wide || undefined}
      data-compact={page?.compact || undefined}
    >
      <Bands
        yourMove={card}
        gist={{
          actions: <StepTools doc={document} cut={sections} live={liveActs} />,
          title: stageTitle(task, "implement"),
          meta: implementMetaText(timing, task, built, activeBuild, stopped),
          facts: header.facts,
          now: header.now,
        }}
        core={
          <>
            <SkippedPageNote task={task} surface="build" />
            {page !== null ? (
              <>
                <OutlineSections
                  {...ownPageProps(props, page, change)}
                  part={buildParts({
                    view,
                    limits: limitsRecorded ? limits : [],
                    decisions,
                    live: liveActs,
                    taskId: mode === "live" ? task.id : undefined,
                  })}
                  standard={(title) => {
                    const section = sectionOf(title)
                    return section !== undefined && title === PROGRAM_DESIGN[0].title
                      ? {
                          fold: true,
                          node: (
                            <TechnicalFold
                              section={section}
                              icon={PROGRAM_DESIGN[0].icon}
                              taskId={task.id}
                              {...where}
                            />
                          ),
                        }
                      : null
                  }}
                  writing={!built}
                  markdownOf={(title) => writtenSection(sectionOf(title)?.markdown)}
                  {...where}
                />
                <AddedSections sections={written} entries={page.entries} {...where} />
              </>
            ) : (
              <>
                {view !== undefined && view.slices.length > 0 ? (
                  <SlicesSection
                    key={task.id}
                    title="Slices"
                    slices={view.slices}
                    columns={view.columns}
                    taskId={mode === "live" ? task.id : undefined}
                  />
                ) : null}
                {limitsRecorded && limits.length > 0 ? (
                  <FoldedGroup>
                    <LimitsFold title="Known limits" limits={limits} />
                  </FoldedGroup>
                ) : null}
              </>
            )}
          </>
        }
        folds={
          page === null && decisions.length > 0 ? (
            <FoldedGroup>
              <DecisionsFold title="Decided while building" decisions={decisions} live={liveActs} />
            </FoldedGroup>
          ) : undefined
        }
        // How the code is shaped, folded, then the file. The file is written when the build starts;
        // until then there is nothing to read.
        more={
          document.markdown === "" ? undefined : (
            <>
              {page === null ? (
                <TechnicalPart
                  sections={written}
                  taskId={task.id}
                  entries={PROGRAM_DESIGN}
                  {...where}
                />
              ) : null}
              <ReadRow taskId={task.id} file={document.file} label="Build log" text="Raw record" />
            </>
          )
        }
      />
    </div>
  )
}
