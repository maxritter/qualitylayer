// The rounds of a stage that ran more than once: a click shows that round's page and records.

import { CheckIcon, CircleDashedIcon, type LucideIcon, XIcon } from "lucide-react"
import type { ReactElement } from "react"
import type { StageAttemptRecord } from "../../factory-contracts.ts"
import { statusWords } from "./factory/stage-words.ts"

const ROUND_ICON: Partial<Record<StageAttemptRecord["status"], LucideIcon>> = {
  passed: CheckIcon,
  incomplete: CheckIcon,
  failed: XIcon,
  cancelled: XIcon,
}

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
        const Icon = ROUND_ICON[item.status] ?? CircleDashedIcon
        return (
          <button
            key={item.attemptId}
            type="button"
            className="fs-round-btn"
            aria-pressed={item.attemptId === shown}
            title={`Round ${item.visit}: ${statusWords(item, idle)}`}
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
