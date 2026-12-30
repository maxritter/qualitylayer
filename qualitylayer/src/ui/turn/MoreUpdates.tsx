import { CheckIcon } from "lucide-react"
import { useEffect, useRef, useState } from "react"
import type { MoreRequest, Question } from "../../core/task/question.ts"
import { useNow } from "../hooks.ts"
import { type MoreKind, moreKind } from "./more-words.ts"

/** The Updated confirmation stays this long, unless it is dismissed. */
const UPDATED_STAYS_MS = 10_000

/** An open request: asked, and not cancelled. */
export const moreOpen = (more: MoreRequest | undefined): more is MoreRequest =>
  more !== undefined && more.cancelled === undefined

/** The agent answered a request: what to confirm, and whether the wording changed. */
export type MoreUpdate = { id: string; kind: MoreKind; reworded: boolean; at: number }

const updatedWords = (update: MoreUpdate) => {
  if (update.kind === "explain") return "the choices are explained"
  if (update.kind === "ask") return "answered"
  return update.reworded ? "rewritten in plainer words" : "more context added"
}

/** The panel turned into a short confirmation. */
export function UpdatedBar({
  update,
  onDismiss,
  testId = "more-status",
}: {
  update: MoreUpdate
  onDismiss: () => void
  testId?: string
}) {
  return (
    <div className="more-st done" role="status" data-testid={testId} data-phase="updated">
      <CheckIcon aria-hidden="true" />
      <span>
        <b>Updated</b> · {updatedWords(update)}
      </span>
      <button type="button" className="q-link" onClick={onDismiss}>
        Dismiss
      </button>
    </div>
  )
}

type Tracked = Pick<Question, "id" | "more" | "found" | "earlier">
type OpenTrack = { at: number; request: string; earlier: number }

function reconcileTrackedQuestions(
  questions: Tracked[],
  open: Map<string, OpenTrack>,
): MoreUpdate[] {
  const arrived: MoreUpdate[] = []
  for (const q of questions) {
    const was = open.get(q.id)
    if (moreOpen(q.more)) {
      if (was?.at !== q.more.at) {
        open.set(q.id, {
          at: q.more.at,
          request: q.more.request,
          earlier: q.earlier?.length ?? 0,
        })
      }
      continue
    }
    if (was === undefined) continue
    open.delete(q.id)
    if (q.more !== undefined || q.found === undefined || q.found.at < was.at) continue
    arrived.push({
      id: q.id,
      kind: moreKind(was.request),
      reworded: (q.earlier?.length ?? 0) > was.earlier,
      at: Date.now(),
    })
  }
  return arrived
}

export function useMoreUpdates(questions: Tracked[]): {
  updates: Record<string, MoreUpdate>
  dismiss: (id: string) => void
} {
  const open = useRef(new Map<string, OpenTrack>())
  const [all, setAll] = useState<Record<string, MoreUpdate>>({})
  const now = useNow(Object.keys(all).length > 0)
  const dismiss = (id: string) =>
    setAll((was) => {
      if (was[id] === undefined) return was
      const { [id]: _gone, ...rest } = was
      return rest
    })
  useEffect(() => {
    const arrived = reconcileTrackedQuestions(questions, open.current)
    if (arrived.length > 0) {
      setAll((had) => {
        const next = { ...had }
        for (const update of arrived) next[update.id] = update
        return next
      })
    }
    if (Object.values(all).some((one) => now - one.at >= UPDATED_STAYS_MS)) {
      setAll((had) =>
        Object.fromEntries(
          Object.entries(had).filter(([, one]) => now - one.at < UPDATED_STAYS_MS),
        ),
      )
    }
  })
  const updates: Record<string, MoreUpdate> = {}
  for (const [id, update] of Object.entries(all)) {
    if (now - update.at < UPDATED_STAYS_MS) updates[id] = update
  }
  return { updates, dismiss }
}
