// The page of a large change once its Plan is approved: its parts, which are built as tasks of their own. The
// one that needs the person leads; when all have shipped, their titles say what people can do now.

import { CheckIcon, NetworkIcon, UserRoundIcon } from "lucide-react"
import type { ReactElement } from "react"
import { counts } from "../../../core/board/search.ts"
import type { BoardCard } from "../../../core/board/types.ts"
import type { TaskDetail } from "../../api.ts"
import { PartRows } from "../../board/PartRows.tsx"
import { waitingMove } from "../../board/presentation.ts"
import { openTarget, taskTarget } from "../../board/task-target.ts"
import { type Route, routeHash } from "../../hooks-route.ts"
import { ApprovedPage } from "../implement/ApprovedPage.tsx"
import type { StageView } from "../stage-view.ts"
import { type LargeChange, partThatAsks, shippedCount, usePartsOf } from "./parts-now.ts"
import "../../board/board.css"

const go = (route: Route) => {
  window.location.hash = routeHash(route)
}

function PartsPage({ task, whole }: { task: TaskDetail; whole: LargeChange }): ReactElement {
  /** The part's task, or its card while it has none. */
  const open = (part: BoardCard) => {
    const target = taskTarget(part)
    if (target) openTarget(target, go)
    else go({ view: "board", project: task.project, card: part.id })
  }
  const asks = partThatAsks(whole)
  const { words, all } = shippedCount(whole)
  const Mark = asks ? UserRoundIcon : all ? CheckIcon : NetworkIcon
  return (
    <div className="bp" data-testid="parts-page">
      <div className="bp-main">
        <div className="bp-now" data-state={asks ? "asks" : "done"}>
          <span className="bp-mark">
            <Mark size={18} aria-hidden="true" />
          </span>
          <div>
            <h2>{asks?.headline ?? words}</h2>
            {asks ? (
              <>
                <p>{words}</p>
                <button
                  type="button"
                  className="q-btn sm primary parts-move"
                  onClick={() => open(asks.part)}
                >
                  {waitingMove(asks.part).move}
                </button>
              </>
            ) : null}
          </div>
        </div>
        <section className="parts-list">
          <h3>{all && whole.cards.every(counts) ? "What people can do now" : "Parts"}</h3>
          <PartRows full parts={{ ...whole, open }} />
        </section>
      </div>
      <aside className="bp-side">
        <ApprovedPage task={task} />
      </aside>
    </div>
  )
}

/**
 * The parts on the page of a stage after the Plan; the page drawn of the result goes before them. They lead while
 * agents are at work, also in the moment before the Board is read, and else stand in the document's place.
 */
export function usePartsPage(task: TaskDetail, { surface, body }: StageView) {
  const here = (surface === "build" || surface === "verify") && body !== "page"
  const whole = usePartsOf(task, here)
  const known = whole !== null || task.largeChange !== undefined
  return {
    leads: here && body === "list" && known,
    page: whole === null ? null : <PartsPage task={task} whole={whole} />,
  }
}
