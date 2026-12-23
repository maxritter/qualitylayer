// The heading of a card that waits for the person on a stage's page: what to decide, and whose move.

import type { LucideIcon } from "lucide-react"
import type { ReactNode } from "react"

export function DecisionHead({ icon: Icon, children }: { icon: LucideIcon; children: ReactNode }) {
  return (
    <div className="fs-gate-head">
      <h2>
        <Icon size={14} aria-hidden="true" />
        <span>{children}</span>
      </h2>
      <span className="fs-chip" data-tone="warn">
        Your decision
      </span>
    </div>
  )
}
