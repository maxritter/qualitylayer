// On a stage that got its work back: which stage sent it, and why. Neutral, since the agent is on it.
import { Undo2Icon } from "lucide-react"
import type { ReactElement } from "react"
import { backFrom } from "../../core/factory-runs/rounds.ts"
import type { StageAttemptRecord } from "../../factory-contracts.ts"
import { formatRelativeTime } from "./factory-helpers.ts"

export function FactoryRunsBack({
  attempts,
  stageId,
}: {
  attempts: readonly StageAttemptRecord[]
  stageId: string
}): ReactElement | null {
  const back = backFrom(attempts, stageId)
  if (!back?.reason) return null
  const { why, at, more } = back.reason
  const beside = [at, more ? `and ${more} more` : ""].filter(Boolean).join(" · ")
  return (
    <div
      data-testid="back-from"
      style={{
        display: "flex",
        gap: 12,
        padding: "14px 16px",
        border: "1px solid var(--ql-line)",
        borderRadius: 10,
        background: "var(--ql-bg-sunken)",
      }}
    >
      <Undo2Icon size={16} aria-hidden="true" />
      <div style={{ flex: 1, minWidth: 0 }}>
        <strong>
          Back from {back.from}: {why}
        </strong>
        {beside ? <div className="fac-note">{beside}</div> : null}
      </div>
      <span className="fac-note">{formatRelativeTime(back.at)}</span>
    </div>
  )
}
