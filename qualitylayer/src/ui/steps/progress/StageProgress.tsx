// A stage while agents work in it, of any factory: the build's own page (BuildPage), or the list of what
// they do. It asks nothing itself, and shows a card above the body only for what waits on the person: a
// stage out of rounds.

import type { ReactElement } from "react"
import type { Api, TaskDetail } from "../../api.ts"
import { useAskedThere } from "../../asked-there.ts"
import { FactoryRunsBack } from "../../factory/FactoryRunsBack.tsx"
import { useNow } from "../../hooks.ts"
import { AgentTurn } from "../../shell/AgentTurn.tsx"
import type { StepDocument } from "../../step-page/document.ts"
import type { StepLive } from "../../step-page/live.ts"
import { useSteadyStep } from "../../step-page/steady.ts"
import { useTurnSnapshot } from "../../turn/projection.ts"
import { useStepsNow } from "../context.ts"
import { StageBlockedCard } from "../factory/StageBlockedCard.tsx"
import { BuildPage } from "../implement/BuildPage.tsx"
import { type BuildNow, buildNow } from "../implement/build-now.ts"
import { checkNow } from "../implement/check-now.ts"
import { WorkLead } from "../implement/WorkNow.tsx"
import { StageFrame, type StageFrameProps } from "../StageFrame.tsx"
import { StageCard } from "../stage-card/StageCard.tsx"
import { StagesBefore } from "../stage-card/StagesBefore.tsx"
import type { StageItems } from "./items.ts"
import { agentsOn, factoryPlace, isCurrent, placeKey, type StagePlace } from "./place.ts"
import { StageList } from "./StageList.tsx"
import { stageItemsOf } from "./stage-items.ts"
import { WorkPage } from "./WorkPage.tsx"

export type StageProgressProps = {
  task: TaskDetail
  view: StagePlace
  /** The step's own file and its sections, as last seen whole. */
  document: StepDocument | null
  /** What its page puts into the task's two rows. */
  frame: Omit<StageFrameProps, "children">
  api?: Api | undefined
  reload?: (() => void) | undefined
  live?: StepLive | undefined
  /** Opens another step of the task. */
  onOpenStage?: ((stageId: string) => void) | undefined
}

/** What the agent does now, in its own words: the first thing on every page of a step it works on. */
function useLead(task: TaskDetail, view: StagePlace, now: number): BuildNow | null {
  const at = buildNow(task, view, now, false)
  const questions = useTurnSnapshot(task.id)?.questions ?? []
  const there = useAskedThere(task, questions)
  // The question above says who waits for whom: nobody works meanwhile.
  if (questions.length > 0 && there) return null
  return at?.state === "working" || at?.asks ? at : null
}

/** A session that stopped has its one line with Continue, where no other column draws it. */
function Stopped({ task, live }: Pick<StageProgressProps, "task" | "live">) {
  const elsewhere = useStepsNow()
  if (elsewhere || live === undefined) return null
  return (
    <AgentTurn
      task={task}
      view="implement"
      onCopy={live.copy}
      {...(live.onOpenAgent ? { onOpenAgent: live.onOpenAgent } : {})}
    />
  )
}

/** The list as last seen whole: rows that are missing for a moment never empty it. */
function useSteadyItems(task: TaskDetail, view: StagePlace, now: number): StageItems {
  const next = stageItemsOf(task, view, now)
  const steady = useSteadyStep(placeKey(task, view), next, null, next.items.length > 0)
  if (!steady.held) return next
  // Held rows are what stood there last: nobody is said to work on them.
  const items = steady.doc.items.map((item) =>
    item.state === "working" ? { ...item, state: "waiting" as const } : item,
  )
  return { ...steady.doc, items }
}

/** What agents do as a list, or what will stand here. */
function StageItemsBody({
  task,
  view,
  now,
  onOpenStage,
}: Pick<StageProgressProps, "task" | "view" | "onOpenStage"> & { now: number }) {
  const { title, items } = useSteadyItems(task, view, now)
  const lead = useLead(task, view, now)
  const place = factoryPlace(view)
  const before =
    place === null ? null : (
      <StagesBefore
        task={task}
        place={place}
        last={3}
        told={view.surface === "verify"}
        onOpen={onOpenStage}
      />
    )
  if (view.surface === "verify")
    return (
      <WorkPage task={task} at={checkNow(task, view, items, now)} list={{ title, items }} now={now}>
        {lead === null ? null : before}
      </WorkPage>
    )
  if (place !== null && lead !== null && view.surface !== "plan")
    return (
      <WorkPage task={task} at={lead} list={{ title, items }} now={now} own>
        {before}
      </WorkPage>
    )
  if (place !== null && view.surface === "stage")
    return (
      <>
        <StageList title={title} items={items} now={now} />
        <StageCard task={task} view={view} place={place} />
      </>
    )
  if (items.length === 0 && !agentsOn(task, view, now).active)
    return (
      <p className="sl-empty" data-testid="stage-list-empty">
        {view.surface === "plan"
          ? "The Plan opens here when it is ready."
          : "The checks appear here when they start."}
      </p>
    )
  return (
    <>
      {lead === null ? null : <WorkLead at={lead} />}
      <StageList title={title} items={items} now={now} />
    </>
  )
}

/** What waits on the person, or what stopped: the one line or card over the body. */
function Waiting({ task, view, api, reload, live }: StageProgressProps) {
  const at = factoryPlace(view)
  const current = isCurrent(task, view)
  return (
    <>
      {current && !["build", "verify"].includes(view.surface) ? (
        <Stopped task={task} live={live} />
      ) : null}
      {at && current ? <FactoryRunsBack attempts={at.run.attempts} stageId={at.stage.id} /> : null}
      {at ? (
        <StageBlockedCard
          taskId={task.id}
          run={at.run}
          attemptId={at.attempt?.attemptId}
          api={api}
          reload={reload}
        />
      ) : null}
    </>
  )
}

export function StageProgress(props: StageProgressProps): ReactElement {
  const { task, view, frame, document, live } = props
  const now = useNow(agentsOn(task, view, Date.now()).active, 30_000)
  return (
    <StageFrame
      {...frame}
      banner={
        <>
          {frame.banner}
          <Waiting {...props} />
        </>
      }
    >
      {view.surface === "build" ? (
        <BuildPage
          task={task}
          place={view}
          now={now}
          document={document}
          live={live}
          onOpenStage={props.onOpenStage}
        />
      ) : (
        <StageItemsBody task={task} view={view} now={now} onOpenStage={props.onOpenStage} />
      )}
    </StageFrame>
  )
}
