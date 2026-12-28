// A step's tasks, each its own row that opens in place; several can stay open. The task in work is
// open and carries its working mark, a done one its check.

import { CheckIcon, ChevronRightIcon } from "lucide-react"
import { useId } from "react"
import { WhoMark } from "../../kit/WhoMark.tsx"
import { InlineMarkdown } from "../../reader/DocReader.tsx"
import { stripInlineCode } from "../../step-page/graph-edges.tsx"
import { TaskDetails } from "./TaskDetails.tsx"
import { cardKey, type Folds } from "./use-folds.ts"
import type { CardState, TaskCard } from "./view.ts"

/**
 * What a bug's card says about its role: a reproduce card ticked before the fix reads "red as
 * expected" (the failing test comes first), the fix card ticked reads "fixed".
 */
export function roleWords(card: TaskCard, cards: readonly TaskCard[]): string | null {
  const { role, state } = card
  if (role === undefined) return null
  if (role === "fix" && state === "done") return "fixed"
  const fixed = cards.every((each) => each.role !== "fix" || each.state === "done")
  if (role === "reproduce" && state === "done" && !fixed) return "red as expected"
  return role.charAt(0).toUpperCase() + role.slice(1)
}

const SPOKEN: Record<CardState, string> = {
  done: "done",
  building: "in work",
  stopped: "stopped here",
  next: "to come",
}

function Mark({ state }: { state: CardState }) {
  if (state === "done")
    return (
      <span className="sp-task-completed" aria-hidden="true">
        <CheckIcon size={8} strokeWidth={3} />
      </span>
    )
  const running = state === "building"
  return <WhoMark who={running ? "agent" : "todo"} running={running} />
}

type RowProps = {
  card: TaskCard
  role: string | null
  open: boolean
  detailId: string
  onToggle: () => void
}

function CardRow({ card, role, open, detailId, onToggle }: RowProps) {
  const { id, title, state } = card
  return (
    <div data-task-id={id} data-state={state}>
      <button
        type="button"
        aria-label={`${id}: ${stripInlineCode(title)}, ${SPOKEN[state]}`}
        aria-expanded={open}
        aria-controls={open ? detailId : undefined}
        className="sp-task-row"
        onClick={onToggle}
      >
        <Mark state={state} />
        <span className="sp-task-id">{id}</span>
        <span className="sp-task-row-copy">
          <span inert className="sp-task-row-title" title={stripInlineCode(title)}>
            <InlineMarkdown text={title} />
          </span>
          {role === null ? null : (
            <span className="sp-task-role" data-testid="task-role">
              {role}
            </span>
          )}
          {state === "stopped" ? (
            <span className="sp-task-row-state">{card.halt ?? "Stopped"}</span>
          ) : null}
        </span>
        <ChevronRightIcon className="sp-task-chev size-3.5 shrink-0" aria-hidden="true" />
      </button>
      {open ? <TaskDetails card={card} id={detailId} /> : null}
    </div>
  )
}

export function TaskCards({ cards, folds }: { cards: readonly TaskCard[]; folds: Folds }) {
  const prefix = useId()
  return (
    <div className="sp-task-cards" data-testid="task-cards">
      {cards.map((card) => {
        const key = cardKey(card.id)
        const open = folds.isOpen(key, card.state === "building")
        return (
          <CardRow
            key={card.id}
            card={card}
            role={roleWords(card, cards)}
            open={open}
            detailId={`${prefix}-${card.id}`}
            onToggle={() => folds.set(key, !open)}
          />
        )
      })}
    </div>
  )
}
