// The page of a stage that builds, of any factory: what the agent does now, between the steps of
// its own list, with its helpers and what it last said, the files it changed so far and the page the person approved.
// The agent reports nothing for it: everything is read from its session and from the code.

import { BotIcon, CheckIcon, CircleIcon } from "lucide-react"
import { useState } from "react"
import type { TaskDetail } from "../../api.ts"
import { InlineMarkdown } from "../../reader/DocReader.tsx"
import { useOptionalRuns } from "../../run-context.tsx"
import { startingRun } from "../../shell/nobody.ts"
import type { StepDocument } from "../../step-page/document.ts"
import type { StepLive } from "../../step-page/live.ts"
import { spanWords } from "../progress/items.ts"
import type { StagePlace } from "../progress/place.ts"
import { StopDocument } from "../stop/StopDocument.tsx"
import { ApprovedPage } from "./ApprovedPage.tsx"
import { type BuildNow, buildNow, helpersNow } from "./build-now.ts"
import { ChangedFiles } from "./ChangedFiles.tsx"
import { WorkNow } from "./WorkNow.tsx"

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

function Helpers({ task, now }: { task: TaskDetail; now: number }) {
  const helpers = helpersNow(task, now)
  if (helpers.length === 0) return null
  return (
    <ul className="bp-helpers" aria-label="Its helpers" data-testid="build-helpers">
      {helpers.map(({ id, words, doing, started }) => (
        <li key={id}>
          <BotIcon aria-hidden="true" />
          <span>
            <InlineMarkdown text={words} />
            {doing ? <small>{doing}</small> : null}
          </span>
          <time>{started === null ? "" : spanWords(now - started)}</time>
        </li>
      ))}
    </ul>
  )
}

/** What the agent is at, between the steps of its own list where it keeps one. */
function Work({ task, at, now }: { task: TaskDetail; at: BuildNow; now: number }) {
  const steps = (task.live?.signals?.todo?.items ?? []).map(
    (item, index): Step => ({ ...item, key: `${index}:${item.text}` }),
  )
  return (
    <ol className="bp-steps" data-testid="build-steps">
      <StepRows steps={steps} state="done" />
      <li className="bp-now" data-state={at.state} data-testid="build-now" aria-current="step">
        <WorkNow task={task} at={at} now={now}>
          <Helpers task={task} now={now} />
        </WorkNow>
      </li>
      <StepRows steps={steps} state="next" />
    </ol>
  )
}

/** Until version 17: a 16.0 build wrote its own record, with its steps and what it decided. */
function OldRecord({ document, live }: { document: StepDocument; live: StepLive | undefined }) {
  return (
    <StopDocument
      markdown={document.markdown}
      leaveOut={["Summary"]}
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
}: {
  task: TaskDetail
  place: StagePlace
  now: number
  document: StepDocument | null
  live: StepLive | undefined
}) {
  const starting = startingRun(task, useOptionalRuns()?.runs ?? []) !== undefined
  const at = buildNow(task, place, now, starting)
  const old = document?.markers.some(({ name }) => name === "slices") ? document : null
  return (
    <div className="bp" data-testid="build-page">
      <div className="bp-main">
        {at ? <Work task={task} at={at} now={now} /> : <ChangedFiles task={task} first={14} />}
        {old ? <OldRecord document={old} live={live} /> : null}
      </div>
      <aside className="bp-side">
        {at ? <ChangedFiles task={task} first={8} /> : null}
        <ApprovedPage task={task} />
      </aside>
    </div>
  )
}
