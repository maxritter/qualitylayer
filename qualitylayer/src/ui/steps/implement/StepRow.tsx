// One step of the build: its number or its check, the title, how far its tasks are, and its tasks when
// it is open. A finished step leads to the code it changed.

import { CheckIcon, ChevronRightIcon, FileDiffIcon } from "lucide-react"
import { InlineMarkdown } from "../../reader/DocReader.tsx"
import { stripInlineCode } from "../../step-page/graph-edges.tsx"
import { spanWords } from "../progress/items.ts"
import { TaskCards } from "./TaskCards.tsx"
import type { Folds } from "./use-folds.ts"
import type { BoardStep, CardState } from "./view.ts"
import { afterWords, doneCards, heldBy } from "./view-read.ts"

export const filesWords = (files: number): string => {
  if (files === 0) return "View changes"
  return files === 1 ? "1 file" : `${files} files`
}

/** `18 min` on a step in work; `after step 6` while an earlier one is not done. */
export function noteOf(step: BoardStep, steps: readonly BoardStep[], now: number): string {
  if (step.status !== "run") return afterWords(heldBy(step, steps))
  return step.since === undefined ? "" : spanWords(now - step.since)
}

const SEGMENT: Record<CardState, string | undefined> = {
  done: "d",
  building: "r",
  stopped: undefined,
  next: undefined,
}

function Segments({ cards }: Pick<BoardStep, "cards">) {
  return (
    <span
      className="ib-segs"
      role="img"
      aria-label={`${doneCards(cards)} of ${cards.length} tasks done`}
    >
      {cards.map((card) => (
        <i key={card.id} className={SEGMENT[card.state]} />
      ))}
    </span>
  )
}

function Badge({ step: { n, status } }: { step: BoardStep }) {
  const done = status === "done"
  return (
    <span className="ib-no" title={done ? `Step ${n} is done` : `Step ${n}`}>
      {done ? <CheckIcon className="size-3.5" strokeWidth={2.5} aria-hidden="true" /> : n}
    </span>
  )
}

export type StepRowProps = {
  step: BoardStep
  /** Minutes in work, or the steps it waits for. */
  note: string
  open: boolean
  folds: Folds
  onToggle: () => void
  onCode: (step: number) => void
}

function Trail({ step, note, onCode }: Pick<StepRowProps, "step" | "note" | "onCode">) {
  if (step.status !== "done")
    return (
      <span className="ib-trail">
        {note === "" ? null : <span className="ib-note">{note}</span>}
        <Segments cards={step.cards} />
      </span>
    )
  return (
    <span className="ib-trail">
      <button
        type="button"
        className="ib-diff-btn"
        data-testid={`step-code-${step.n}`}
        aria-label={`${filesWords(step.files)}, the code of step ${step.n}`}
        onClick={() => onCode(step.n)}
      >
        <FileDiffIcon className="size-3" aria-hidden="true" />
        {filesWords(step.files)}
      </button>
    </span>
  )
}

const SPOKEN: Record<BoardStep["status"], string> = {
  done: "done",
  run: "in work",
  progress: "begun",
  wait: "to come",
}

export function StepRow({ step, note, open, folds, onToggle, onCode }: StepRowProps) {
  return (
    <li
      data-slice={step.n}
      className="ib-slice"
      data-testid="slice"
      data-status={step.status}
      data-open={open}
    >
      <div className="ib-head-wrap">
        <button type="button" className="ib-head" aria-expanded={open} onClick={onToggle}>
          <span className="sr-only">Step {step.n}: </span>
          <Badge step={step} />
          <span className="ib-title" title={stripInlineCode(step.title)}>
            <InlineMarkdown text={step.title} />
          </span>
          <span className="sr-only">, {SPOKEN[step.status]}</span>
        </button>
        <Trail step={step} note={note} onCode={onCode} />
        <button
          type="button"
          className="ib-chev-btn"
          tabIndex={-1}
          aria-hidden="true"
          onClick={onToggle}
        >
          <ChevronRightIcon className="ib-chev size-3.5" />
        </button>
      </div>
      {open ? (
        <div className="ib-tasks" data-testid="slice-open">
          <TaskCards cards={step.cards} folds={folds} />
        </div>
      ) : null}
    </li>
  )
}
