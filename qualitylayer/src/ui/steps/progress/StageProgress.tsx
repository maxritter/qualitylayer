// A stage while agents work in it, of any factory: the build's own page (BuildStage), or the list of what
// they do. It asks nothing itself, and shows a card above the body only for what waits on the person: a
// stage out of rounds, or the choice of a reviewer.

import type { ReactElement } from "react"
import type { Api, DocSections, TaskDetail } from "../../api.ts"
import { useNow } from "../../hooks.ts"
import { AgentTurn } from "../../shell/AgentTurn.tsx"
import type { StepDocument } from "../../step-page/document.ts"
import type { StepLive } from "../../step-page/live.ts"
import { useSteadyStep } from "../../step-page/steady.ts"
import { useStepsNow } from "../context.ts"
import { StageBlockedCard } from "../factory/StageBlockedCard.tsx"
import { BuildStage } from "../implement/BuildStage.tsx"
import { stepActivity } from "../readiness.ts"
import { StageFrame, type StageFrameProps } from "../StageFrame.tsx"
import { StageCard } from "../stage-card/StageCard.tsx"
import { ReviewCandidate } from "../verify/ReviewCandidate.tsx"
import type { StageItems } from "./items.ts"
import { agentsOn, factoryPlace, isCurrent, placeKey, type StagePlace } from "./place.ts"
import { StageList } from "./StageList.tsx"
import { stageItemsOf } from "./stage-items.ts"

export type StageProgressProps = {
  task: TaskDetail
  view: StagePlace
  /** The step's own file and its sections, as last seen whole. */
  document: StepDocument | null
  sections: DocSections | null
  /** What its page puts into the task's two rows. */
  frame: Omit<StageFrameProps, "children">
  api?: Api | undefined
  reload?: (() => void) | undefined
  live?: StepLive | undefined
}

/** What an empty list says: what the agent does right now, else what will stand here. */
function emptyWords(task: TaskDetail, place: StagePlace, now: number): string {
  const { surface } = place
  const activity = isCurrent(task, place) ? stepActivity(task, now) : undefined
  if (activity) return activity
  if (surface === "build")
    return isCurrent(task, place)
      ? "The steps appear here as soon as the agent lists them."
      : "The agent kept no list of steps."
  if (surface === "plan") return "The Plan opens here when it is ready."
  return "The checks appear here when they start."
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
}: Pick<StageProgressProps, "task" | "view"> & { now: number }) {
  const { title, items } = useSteadyItems(task, view, now)
  // An agent that names no step works all the same: its last words stand under the list, and no row
  // is guessed.
  const idle = items.every((item) => item.state !== "working")
  const doing = agentsOn(task, view, now).active && idle ? stepActivity(task, now) : undefined
  const place = view.surface === "stage" ? factoryPlace(view) : null
  if (place !== null)
    return (
      <>
        <StageList title={title} items={items} now={now} />
        <StageCard task={task} view={view} place={place} now={now} />
      </>
    )
  if (items.length === 0)
    return (
      <p className="sl-empty" data-testid="stage-list-empty">
        {emptyWords(task, view, now)}
      </p>
    )
  return (
    <>
      <StageList title={title} items={items} now={now} />
      {doing ? (
        <p className="sl-now" role="status" data-testid="stage-list-now">
          {doing}
        </p>
      ) : null}
    </>
  )
}

/** What waits on the person, or what stopped: the one line or card over the body. */
function Waiting({ task, view, api, reload, live }: StageProgressProps) {
  const at = factoryPlace(view)
  const current = isCurrent(task, view)
  const receipt = task.verifyActivity
  return (
    <>
      {current && view.surface !== "build" ? <Stopped task={task} live={live} /> : null}
      {at ? (
        <StageBlockedCard
          taskId={task.id}
          run={at.run}
          attemptId={at.attempt?.attemptId}
          api={api}
          reload={reload}
        />
      ) : null}
      {view.surface === "verify" &&
      current &&
      api?.reviewCandidates &&
      api.selectReviewCandidate ? (
        <ReviewCandidate
          key={`${task.id}:${receipt?.judgeRefusal?.at ?? ""}:${receipt?.projectChecks?.checkout?.head ?? ""}`}
          id={task.id}
          reviewCandidates={api.reviewCandidates}
          selectReviewCandidate={api.selectReviewCandidate}
          reload={reload}
        />
      ) : null}
    </>
  )
}

export function StageProgress(props: StageProgressProps): ReactElement {
  const { task, view, frame, document, sections, live } = props
  const now = useNow(agentsOn(task, view, Date.now()).active, 30_000)
  const list = <StageItemsBody task={task} view={view} now={now} />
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
        <BuildStage
          task={task}
          place={view}
          now={now}
          document={document}
          sections={sections}
          live={live}
          without={list}
        />
      ) : (
        list
      )}
    </StageFrame>
  )
}
