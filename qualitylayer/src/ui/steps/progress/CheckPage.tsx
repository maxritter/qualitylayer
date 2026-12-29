// The page of the last stage while agents check the change: what goes on now, the checks and reviewers
// with where each stands, and beside them the results that have to hold. In the look of the build's page.

import { CheckIcon, CircleIcon } from "lucide-react"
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

const holds = ({ state }: ProofRow) => state === "proven" || state === "confirmed"

function Results({ proof }: { proof: readonly ProofRow[] }) {
  if (proof.length === 0) return null
  const proven = proof.filter(holds).length
  return (
    <section className="bp-part" aria-label={AGREED_HEADING} data-testid="check-results">
      <h3>
        {AGREED_HEADING}
        {proven > 0 ? (
          <span className="bd-n">
            {proven} of {proof.length}
          </span>
        ) : null}
      </h3>
      <ul className="bp-results">
        {proof.map((row) => {
          const Mark = holds(row) ? CheckIcon : CircleIcon
          return (
            <li key={row.point} data-holds={holds(row)}>
              <Mark aria-hidden="true" />
              <span>
                <InlineMarkdown text={row.title} />
                <span className="sr-only">, {row.words}</span>
              </span>
            </li>
          )
        })}
      </ul>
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
            <WorkNow task={task} at={at} now={now} />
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
