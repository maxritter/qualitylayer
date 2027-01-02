// The rounds of a stage that ran more than once: a click shows that round's page and records.

import { CheckIcon, CircleDashedIcon } from "lucide-react"
import type { ReactElement } from "react"
import type { StageAttemptRecord } from "../../factory-contracts.ts"
import { statusWords } from "./factory/stage-words.ts"

/** The round ran to its end, whatever it found: what it found stands on its page. */
const isOver = ({ status }: StageAttemptRecord): boolean =>
  status === "passed" || status === "incomplete" || status === "failed"

export function StageRounds({
  attempts,
  shown,
  idle,
  onSelect,
}: {
  attempts: readonly StageAttemptRecord[]
  shown: string | undefined
  /** No agent works on the task, so no round is under way. */
  idle: boolean
  onSelect: (attemptId: string) => void
}): ReactElement | null {
  if (attempts.length < 2) return null
  return (
    <fieldset className="fs-rounds" aria-label="Rounds">
      {attempts.map((item) => {
        const Icon = isOver(item) ? CheckIcon : CircleDashedIcon
        return (
          <button
            key={item.attemptId}
            type="button"
            className="fs-round-btn"
            aria-pressed={item.attemptId === shown}
            title={`Round ${item.visit}: ${isOver(item) ? "done" : statusWords(item, idle)}`}
            onClick={() => onSelect(item.attemptId)}
          >
            <Icon size={13} aria-hidden="true" />
            Round {item.visit}
          </button>
        )
      })}
    </fieldset>
  )
}
