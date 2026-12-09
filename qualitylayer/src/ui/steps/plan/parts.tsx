// The parts the Plan of a task draws over its document: the line that says who reviewed the Plan and
// a Your call inline under the decision it belongs to. Each draws from the text QualityLayer or the
// agent wrote; none invents a word.

import { WhoMark } from "../../kit/WhoMark.tsx"
import { OutsideDecide } from "../../OutsideDecide.tsx"
import { useOutside } from "../../outside.ts"
import { InlineMarkdown } from "../../reader/DocReader.tsx"
import type { PartProps } from "../../step-page/PlanningParts.tsx"
import type { ItemCard } from "../../step-page/state.ts"
import { reviewOf } from "./plan-model.ts"
import { ReviewBlock } from "./ReviewBlock.tsx"

export { ReviewBlock }

/** The Reviews part QualityLayer writes between its markers. */
export function ReviewedBy({ marker }: PartProps) {
  const review = reviewOf(marker.fallback)
  return review === null ? null : <ReviewBlock review={review} />
}

const LETTERS = ["A", "B"] as const

function pickedIndex(card: ItemCard, recommended: number): number | null {
  if (card.answer === undefined) return null
  const letter = card.answer.note
    ?.trim()
    .match(/^([AB])\b/i)?.[1]
    ?.toUpperCase()
  if (letter === "A") return 0
  if (letter === "B") return 1
  return card.answer.kind === "change" ? 1 : recommended
}

function CallFooter({
  outside,
  open,
  picked,
  card,
  acts,
}: {
  outside: boolean
  open: boolean
  picked: number | null
  card: ItemCard
  acts: PartProps["live"]
}) {
  return (
    <>
      {outside && open ? (
        <div className="pl-call-f">
          <OutsideDecide labels={[]} />
        </div>
      ) : null}
      {picked !== null && acts !== undefined ? (
        <div className="pl-call-f">
          <span>
            You chose {LETTERS[picked]}.
            {card.answer?.kind === "change"
              ? ` Send changes: the planner folds ${LETTERS[picked]} into the Plan.`
              : ""}
          </span>
          <button type="button" className="q-link" onClick={() => acts.answer(card.id, null)}>
            Undo
          </button>
        </div>
      ) : null}
    </>
  )
}

/**
 * A Your call: a choice that only showed up once the design was drawn. Two options and the one the
 * agent recommends. Agreement accepts that recommendation; either letter can be an explicit
 * choice. Picking the alternative asks the planner to change the Plan.
 */
export function YourCall({
  card,
  mode,
  live,
}: {
  card: ItemCard
  mode: PartProps["mode"]
  live: PartProps["live"]
}) {
  // The agent runs in the terminal: the call is made there, and the card only reads.
  const outside = useOutside() && mode === "live"
  const call = card.call
  if (call === undefined) return null
  const picked = pickedIndex(card, call.recommended)
  const open = card.state === "open"
  const acts = mode === "live" && !outside ? live : undefined
  return (
    <div
      className="pl-call"
      id={card.target}
      tabIndex={-1}
      data-testid="your-call"
      data-state={open ? "open" : "answered"}
    >
      <div className="pl-call-h">
        <WhoMark who={open ? "you" : "done"} />
        <span className="kd">Your call</span>
        <span className="k">it showed up only once the design was drawn</span>
      </div>
      <fieldset className="pl-opts">
        <legend className="sr-only">{`Your call: ${card.what}`}</legend>
        {LETTERS.map((letter, index) => (
          <button
            key={letter}
            type="button"
            className="pl-opt"
            data-letter={letter}
            aria-pressed={picked === index}
            disabled={acts === undefined}
            onClick={() =>
              acts?.answer(card.id, {
                kind: index === call.recommended ? "agree" : "change",
                note: letter,
                at: Date.now(),
              })
            }
          >
            <span className="n">{letter}</span>
            <span className="l">
              <InlineMarkdown text={call.options[index] ?? ""} />
            </span>
            {call.recommended === index && picked === null ? (
              <span className="rec">recommended</span>
            ) : null}
          </button>
        ))}
      </fieldset>
      <CallFooter outside={outside} open={open} picked={picked} card={card} acts={acts} />
    </div>
  )
}
