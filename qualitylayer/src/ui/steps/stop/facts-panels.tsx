// What a click on a count of the facts line shows: the rows of proof further down, or a review's points
// and the checks as lists under the header. A count with nothing behind it opens nothing.

import type { TaskDetail } from "../../api.ts"
import { jumpTo } from "../../step-page/jump.ts"
import type { StageItems } from "../progress/items.ts"
import { reviewedPoints } from "../progress/review-only-items.ts"
import { StageList } from "../progress/StageList.tsx"
import { stageItemsOf } from "../progress/stage-items.ts"
import type { StageView } from "../stage-view.ts"
import { PROOF_ID } from "./ProofRows.tsx"
import type { Behind } from "./StopFactsLine.tsx"

/** The lists by their test ids, two of the panels the line opens one at a time (StopLines). */
type FactsList = "stop-points" | "stop-checks"

export function factsPanels(
  { task, view, now }: { task: TaskDetail; view: StageView; now: number },
  [panel, setPanel]: [string | null, (id: string | null) => void],
) {
  const { surface, stop } = view
  const record = surface === "review" ? task.reviewOnly?.record : null
  const lists: Record<FactsList, StageItems | null> = {
    "stop-points": record ? reviewedPoints(record) : null,
    "stop-checks": stop?.facts ? stageItemsOf(task, view, now) : null,
  }
  const under = (id: FactsList): Behind | undefined =>
    lists[id]?.items.length
      ? { open: () => setPanel(panel === id ? null : id), expanded: panel === id }
      : undefined
  const shown = lists[panel as FactsList] ?? null
  return {
    behind: {
      proof: stop?.proof.length ? { open: () => jumpTo(PROOF_ID) } : under("stop-points"),
      checks: under("stop-checks"),
    },
    list: shown && (
      <div className="stop-panel" data-testid={panel}>
        <StageList {...shown} now={now} />
      </div>
    ),
  }
}
