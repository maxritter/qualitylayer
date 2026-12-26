// A stage while agents work in it, of any factory: the frame, one line that says since when and that
// nobody is needed, and the list. It never opens a row, asks nothing itself, and shows a card above
// the list only for what waits on the person: a stage out of rounds, or the choice of a reviewer.

import type { ReactElement } from "react"
import type { Api, TaskDetail } from "../../api.ts"
import { useNow } from "../../hooks.ts"
import { useOptionalRuns } from "../../run-context.tsx"
import { AgentTurn } from "../../shell/AgentTurn.tsx"
import { startingRun } from "../../shell/nobody.ts"
import type { StepLive } from "../../step-page/live.ts"
import { useSteadyStep } from "../../step-page/steady.ts"
import { useStepsNow } from "../context.ts"
import { StageBlockedCard } from "../factory/StageBlockedCard.tsx"
import { stepActivity } from "../readiness.ts"
import { StageFrame, type StageFrameProps } from "../StageFrame.tsx"
import { ReviewCandidate } from "../verify/ReviewCandidate.tsx"
import { buildIsWhole } from "./build-items.ts"
import type { StageItems } from "./items.ts"
import { agentsOn, factoryPlace, isCurrent, type StagePlace } from "./place.ts"
import { progressMeta } from "./progress-meta.ts"
import { StageList } from "./StageList.tsx"
import { stageItemsOf } from "./stage-items.ts"

export type StageProgressProps = {
  task: TaskDetail
  view: StagePlace
  /** The stage's header as its page draws it; the meta line comes from here. */
  frame: Omit<StageFrameProps, "meta" | "children">
  api?: Api | undefined
  reload?: (() => void) | undefined
  live?: StepLive | undefined
}

/** What an empty list says: what the agent does right now, else what will stand here. */
function emptyWords(task: TaskDetail, { surface, stage }: StagePlace, now: number): string {
  const activity = stepActivity(task, now)
  if (activity) return activity
  if (surface === "build") return "The steps appear here as soon as the agent lists them."
  if (surface === "plan") return "The Plan opens here when it is ready."
  if (surface === "stage")
    return stage?.description ?? stage?.outputs ?? "Nothing was written down."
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

/** The list as last seen whole: a half-written set of steps never replaces it. */
function useSteadyItems(task: TaskDetail, view: StagePlace, now: number): StageItems {
  const next = stageItemsOf(task, view, now)
  const whole = view.surface === "build" ? buildIsWhole(task) : next.items.length > 0
  const key = `${task.id}:${view.stage?.id ?? view.step}:${view.attempt?.attemptId ?? ""}`
  const steady = useSteadyStep(key, next, null, whole)
  if (!steady.held) return next
  // Held rows are what stood there last: nobody is said to work on them.
  const items = steady.doc.items.map((item) =>
    item.state === "working" ? { ...item, state: "waiting" as const } : item,
  )
  return { ...steady.doc, items }
}

export function StageProgress({
  task,
  view,
  frame,
  api,
  reload,
  live,
}: StageProgressProps): ReactElement {
  const now = useNow(agentsOn(task, view, Date.now()).active, 30_000)
  const { title, items } = useSteadyItems(task, view, now)
  const starting = startingRun(task, useOptionalRuns()?.runs ?? []) !== undefined
  const at = factoryPlace(view)
  const current = isCurrent(task, view)
  const receipt = task.verifyActivity
  // An agent that names no step works all the same: its last words stand under the list, and no row
  // is guessed.
  const idle = items.every((item) => item.state !== "working")
  const doing = agentsOn(task, view, now).active && idle ? stepActivity(task, now) : undefined
  return (
    <StageFrame
      {...frame}
      meta={progressMeta(task, view, now, starting)}
      banner={
        <>
          {frame.banner}
          {current ? <Stopped task={task} live={live} /> : null}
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
      }
    >
      {items.length > 0 ? (
        <>
          <StageList title={title} items={items} now={now} taskId={task.id} />
          {doing ? (
            <p className="sl-now" role="status" data-testid="stage-list-now">
              {doing}
            </p>
          ) : null}
        </>
      ) : (
        <p className="sl-empty" data-testid="stage-list-empty">
          {emptyWords(task, view, now)}
        </p>
      )}
    </StageFrame>
  )
}
