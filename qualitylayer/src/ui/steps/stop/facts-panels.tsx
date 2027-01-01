// What a click on a count of a stop's facts shows: the rows of proof further down, or a review's points and
// the checks as lists under the row. A count with nothing behind it opens nothing.

import type { TaskDetail } from "../../api.ts"
import { InlineMarkdown } from "../../reader/DocReader.tsx"
import { jumpTo } from "../../step-page/jump.ts"
import type { StageItems } from "../progress/items.ts"
import { reviewedPoints } from "../progress/review-only-items.ts"
import { StageList } from "../progress/StageList.tsx"
import { stageItemsOf } from "../progress/stage-items.ts"
import type { StageView } from "../stage-view.ts"
import { PROOF_ID } from "./ProofRows.tsx"
import { type Behind, smallerFindings } from "./StopFactsLine.tsx"

export function factsPanels({
  task,
  view,
  now,
}: {
  task: TaskDetail
  view: StageView
  now: number
}): Record<"proof" | "checks" | "smaller", Behind | undefined> {
  const { surface, stop } = view
  const list = (id: string, items: StageItems | null): Behind | undefined =>
    items?.items.length
      ? {
          panel: (
            <div className="stop-panel" data-testid={id}>
              <StageList {...items} now={now} />
            </div>
          ),
        }
      : undefined
  const smaller = smallerFindings(stop?.facts ?? {})
  const record = surface === "review" ? task.reviewOnly?.record : null
  return {
    proof: stop?.proof.length
      ? { open: () => jumpTo(PROOF_ID) }
      : list("stop-points", record ? reviewedPoints(record) : null),
    checks: list("stop-checks", stop?.facts ? stageItemsOf(task, view, now) : null),
    smaller:
      smaller.length === 0
        ? undefined
        : {
            panel: (
              <ul className="stop-panel stop-found">
                {smaller.map((what) => (
                  <li key={what}>
                    <InlineMarkdown text={what} />
                  </li>
                ))}
              </ul>
            ),
          },
  }
}
