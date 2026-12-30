// The page of the last stage while agents check the change: what goes on now, the checks and reviewers
// with where each stands, and beside them the results that have to hold. In the look of the build's page.

import { CheckIcon, ChevronRightIcon, CircleIcon } from "lucide-react"
import { useState } from "react"
import { holds } from "../../../core/proof-words.ts"
import type { ProofRow } from "../../../core/stop/types.ts"
import type { TaskDetail } from "../../api.ts"
import { InlineMarkdown } from "../../reader/DocReader.tsx"
import { AGREED_HEADING } from "../../section-words.ts"
import { ApprovedPage } from "../implement/ApprovedPage.tsx"
import { checkNow } from "../implement/build-now.ts"
import { WorkNow } from "../implement/WorkNow.tsx"
import type { StageItem, StageItemState, StageItems } from "./items.ts"
import type { StagePlace } from "./place.ts"
import { StageList } from "./StageList.tsx"

/** One result in a line; a click reads the whole sentence. */
function Result({ row }: { row: ProofRow }) {
  const [open, setOpen] = useState(false)
  const Mark = holds(row) ? CheckIcon : CircleIcon
  return (
    <li data-holds={holds(row)}>
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Mark aria-hidden="true" />
        <span>
          <InlineMarkdown text={row.title} />
          <span className="sr-only">, {row.words}</span>
        </span>
      </button>
    </li>
  )
}

/** How many of the agreed results hold, as a bar; below it only those that are still open. */
function Results({ proof }: { proof: readonly ProofRow[] }) {
  const [all, setAll] = useState(false)
  if (proof.length === 0) return null
  const open = proof.filter((row) => !holds(row))
  const proven = proof.length - open.length
  const shown = all ? proof : open
  return (
    <section className="bp-part" aria-label={AGREED_HEADING} data-testid="check-results">
      <h3>
        <button
          type="button"
          className="bp-count"
          aria-expanded={all}
          disabled={proven === 0}
          onClick={() => setAll(!all)}
        >
          {AGREED_HEADING}
          <span className="bd-n">
            {proven} of {proof.length} so far
          </span>
          {proven > 0 ? <ChevronRightIcon aria-hidden="true" /> : null}
        </button>
      </h3>
      <div className="bp-bar" aria-hidden="true">
        {[...proof.filter(holds), ...open].map((row) => (
          <i key={row.point} data-holds={holds(row)} />
        ))}
      </div>
      {shown.length > 0 ? (
        <ul className="bp-results">
          {shown.map((row) => (
            <Result key={row.point} row={row} />
          ))}
        </ul>
      ) : null}
    </section>
  )
}

const ORDER: Partial<Record<StageItemState, number>> = {
  working: 0,
  fixing: 1,
  failed: 1,
  waiting: 2,
}
const rank = ({ state }: StageItem) => ORDER[state] ?? 3

/** What runs first, then what is still to come, then what is over. What cannot run here is told at the end. */
const underway = (items: readonly StageItem[]): StageItem[] =>
  items
    .filter(({ state }) => state !== "not-run" && state !== "not-needed")
    .toSorted((a, b) => rank(a) - rank(b))

export function CheckPage({
  task,
  place,
  list,
  now,
}: {
  task: TaskDetail
  place: StagePlace
  list: StageItems
  now: number
}) {
  const at = checkNow(task, place, list.items, now)
  return (
    <div className="bp" data-testid="check-page">
      <div className="bp-main">
        {at ? (
          <div className="bp-now" data-state={at.state} data-testid="check-now">
            {/* The checks below are the news here, not what was said before. */}
            <WorkNow at={at} now={now} earlier={1} />
          </div>
        ) : null}
        <StageList title={list.title} items={underway(list.items)} now={now} />
      </div>
      <aside className="bp-side">
        <Results proof={place.stop?.proof ?? []} />
        <ApprovedPage task={task} />
      </aside>
    </div>
  )
}
