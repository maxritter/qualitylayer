// The page of a stage that builds, of any factory: the slices the agent keeps in 02-implement.md, with what it does
// now at the task it is at; else what it does now, between the steps of its own list. Beside them the files it
// changed so far and the page the person approved. The agent reports nothing for it.

import { BotIcon, CheckIcon, CircleIcon } from "lucide-react"
import { type ReactNode, useState } from "react"
import type { Slice } from "../../../core/docs/slices.ts"
import type { TaskDetail } from "../../api.ts"
import { InlineMarkdown } from "../../reader/DocReader.tsx"
import { useOptionalRuns } from "../../run-context.tsx"
import { startingRun } from "../../shell/nobody.ts"
import type { StepDocument } from "../../step-page/document.ts"
import type { StepLive } from "../../step-page/live.ts"
import { spanWords } from "../progress/items.ts"
import { factoryPlace, type StagePlace } from "../progress/place.ts"
import { StagesBefore } from "../stage-card/StagesBefore.tsx"
import { StopDocument } from "../stop/StopDocument.tsx"
import { ApprovedPage } from "./ApprovedPage.tsx"
import { BuildCost } from "./BuildCost.tsx"
import { type BuildNow, buildNow, helpersNow } from "./build-now.ts"
import { ChangedFiles } from "./ChangedFiles.tsx"
import { openTask, Slices } from "./Slices.tsx"
import { Said, WorkNow } from "./WorkNow.tsx"

type Step = { key: string; text: string; state: "done" | "now" | "next" }

/** So many finished or coming steps stand in one row, so the one in work is always in view. */
const FOLD_FROM = 5

function StepRows({ steps, state }: { steps: readonly Step[]; state: "done" | "next" }) {
  const [all, setAll] = useState(false)
  const rows = steps.filter((step) => step.state === state)
  const Mark = state === "done" ? CheckIcon : CircleIcon
  const folded = !all && rows.length >= FOLD_FROM
  if (rows.length === 0) return null
  if (folded)
    return (
      <li className="bp-step" data-state={state}>
        <Mark aria-hidden="true" />
        <button type="button" className="bp-more" onClick={() => setAll(true)}>
          {rows.length} {state === "done" ? "steps done" : "more steps"}
        </button>
      </li>
    )
  return rows.map(({ key, text }) => (
    <li key={key} className="bp-step" data-state={state}>
      <Mark aria-hidden="true" />
      <span>
        <InlineMarkdown text={text} />
        <span className="sr-only">, {state === "done" ? "done" : "to come"}</span>
      </span>
    </li>
  ))
}

/** More helpers than this fold behind their number: what the agent is at stays in view. */
const HELPERS_SHOWN = 6

function Helpers({ task, now }: { task: TaskDetail; now: number }) {
  const [all, setAll] = useState(false)
  const helpers = helpersNow(task, now)
  if (helpers.length === 0) return null
  // One hidden helper would cost the line it saves.
  const folds = helpers.length > HELPERS_SHOWN + 1
  const shown = folds && !all ? helpers.slice(0, HELPERS_SHOWN) : helpers
  return (
    <div className="bp-helpers" data-testid="build-helpers">
      {helpers.length > 1 ? <h3>{helpers.length} helpers at work</h3> : null}
      <ul aria-label="Its helpers">
        {shown.map(({ id, words, started }) => (
          <li key={id} title={words}>
            <BotIcon aria-hidden="true" />
            <span>{words}</span>
            <time>{started === null ? "" : spanWords(now - started)}</time>
          </li>
        ))}
      </ul>
      {folds ? (
        <button
          type="button"
          className="bp-more"
          aria-expanded={all}
          onClick={() => setAll((on) => !on)}
        >
          {all ? "Show fewer" : `${helpers.length - shown.length} more`}
        </button>
      ) : null}
    </div>
  )
}

type WorkProps = { task: TaskDetail; at: BuildNow; now: number }

/** What goes on now. It stands beside other steps, or by itself. */
function Now({ task, at, now, children }: WorkProps & { children?: ReactNode }) {
  return (
    <div className="bp-now" data-state={at.state} data-testid="build-now" aria-current="step">
      <WorkNow at={at}>
        {children}
        <Helpers task={task} now={now} />
      </WorkNow>
    </div>
  )
}

/** The slices, with what goes on now at the task it is for, or above them once every task is ticked. */
function SlicedWork({
  slices,
  since,
  at,
  ...rest
}: Omit<WorkProps, "at"> & {
  slices: readonly Slice[]
  since: number
  at: BuildNow | null
}) {
  const open = openTask(slices)
  return (
    <div className="bp-main" data-testid="build-steps">
      {at && !open ? <Now {...rest} at={at} /> : null}
      <Slices
        taskId={rest.task.id}
        slices={slices}
        working={at?.state === "working"}
        now={
          at && open ? (
            <Now {...rest} at={{ ...at, title: open.title }}>
              <Said at={at} since={since} now={rest.now} />
            </Now>
          ) : null
        }
      />
    </div>
  )
}

/** What the agent is at, between the steps of its own list where it keeps one. */
function Work({ task, at, now }: WorkProps) {
  const steps = (task.live?.signals?.todo?.items ?? []).map(
    (item, index): Step => ({ ...item, key: `${index}:${item.text}` }),
  )
  return (
    <ol className="bp-steps" data-testid="build-steps">
      <StepRows steps={steps} state="done" />
      <li>
        <Now task={task} at={at} now={now} />
      </li>
      <StepRows steps={steps} state="next" />
    </ol>
  )
}

/** Until version 17: a 16.0 build wrote its own record, with what it decided and could not solve. */
function OldRecord({
  document,
  live,
  sliced,
}: {
  document: StepDocument
  live: StepLive | undefined
  /** Its slices stand above, with their tasks. */
  sliced: boolean
}) {
  return (
    <StopDocument
      markdown={document.markdown}
      leaveOut={sliced ? ["Summary", "Slices"] : ["Summary"]}
      proof={[]}
      onProof={() => undefined}
      live={live}
    />
  )
}

export function BuildPage({
  task,
  place,
  now,
  document,
  live,
  onOpenStage,
}: {
  task: TaskDetail
  place: StagePlace
  now: number
  document: StepDocument | null
  live: StepLive | undefined
  /** Opens another step of the task. */
  onOpenStage?: ((stageId: string) => void) | undefined
}) {
  const starting = startingRun(task, useOptionalRuns()?.runs ?? []) !== undefined
  const at = buildNow(task, place, now, starting)
  const page = task.pages?.find(({ step }) => step === "implement")
  const slices = page?.slices ?? []
  const sliced = slices.length > 0
  const beside = sliced || at !== null
  const own = factoryPlace(place)
  const old = document?.markers.some(({ name }) => name === "slices") ? document : null
  return (
    <div className="bp" data-testid="build-page">
      <div className="bp-main">
        {sliced ? (
          <SlicedWork task={task} slices={slices} since={page?.slicesAt ?? 0} at={at} now={now} />
        ) : null}
        {!sliced && at ? <Work task={task} at={at} now={now} /> : null}
        {own && at ? <StagesBefore task={task} place={own} last={3} onOpen={onOpenStage} /> : null}
        {beside ? null : <ChangedFiles task={task} first={14} />}
        {old ? <OldRecord document={old} live={live} sliced={sliced} /> : null}
      </div>
      <aside className="bp-side">
        {beside ? <ChangedFiles task={task} first={5} /> : null}
        <ApprovedPage task={task} />
        <BuildCost task={task} />
      </aside>
    </div>
  )
}
