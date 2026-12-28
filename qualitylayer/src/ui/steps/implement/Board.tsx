// The steps of a build as a list, each open down to its tasks. A row the person closed stays closed.

import { useLayoutEffect, useRef } from "react"
import { jumpTo } from "../../step-page/jump.ts"
import { noteOf, StepRow } from "./StepRow.tsx"
import { type Folds, stepKey } from "./use-folds.ts"
import type { BoardStep } from "./view.ts"

/** Where a jump lands: a step, or one of its tasks. `seq` tells two jumps to the same place apart. */
export type Focus = { n: number; card?: string | undefined; seq: number }

const targetOf = (board: HTMLElement | null, { n, card }: Focus) => {
  const task = card ? ` [data-task-id="${CSS.escape(card)}"] .sp-task-row` : ""
  return board?.querySelector<HTMLElement>(`[data-slice="${n}"]${task}`)
}

export function Board({
  steps,
  now,
  folds,
  focus,
  onCode,
}: {
  steps: readonly BoardStep[]
  now: number
  folds: Folds
  focus: Focus | null
  onCode: (step: number) => void
}) {
  const board = useRef<HTMLOListElement>(null)
  // Whoever asks for a jump opened its step in the same turn, so its row is drawn by now.
  useLayoutEffect(() => {
    const target = focus && targetOf(board.current, focus)
    if (target) jumpTo(target)
  }, [focus])
  return (
    <ol ref={board} className="ib-board" data-testid="board">
      {steps.map((step) => {
        const key = stepKey(step.n)
        const open = folds.isOpen(key, true)
        return (
          <StepRow
            key={step.n}
            step={step}
            note={noteOf(step, steps, now)}
            open={open}
            folds={folds}
            onToggle={() => folds.set(key, !open)}
            onCode={onCode}
          />
        )
      })}
    </ol>
  )
}
