// A checks or reviews stage that used up its fix rounds stops and asks the person: fix once more, or
// run the stage again as the code is now. Either gives the stage its rounds back and wakes the agent.

import { RefreshCwIcon, ShieldAlertIcon, WrenchIcon } from "lucide-react"
import { type ReactElement, useState } from "react"
import { Button } from "@/components/ui/button"
import { stageBlocked } from "../../../core/factory-runtime/stage-hold.ts"
import type { ResolvedFactoryRun } from "../../../factory-contracts.ts"
import type { Api } from "../../api.ts"
import { DecisionHead } from "./DecisionHead.tsx"

export function StageBlockedCard({
  taskId,
  run,
  attemptId,
  api,
  reload,
}: {
  taskId: string
  run: ResolvedFactoryRun
  /** The round the page shows: the card stands only on the round that stopped. */
  attemptId: string | undefined
  api?: Api
  reload?: () => void
}): ReactElement | null {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const blocked = stageBlocked(run)
  if (blocked === null || blocked.attempt.attemptId !== attemptId) return null
  const { stage, attempt, back } = blocked
  const backLabel = run.pinnedSpec.blueprint.stages[back]?.displayName ?? back
  const go = async (action: "retry-stage" | "back") => {
    setBusy(true)
    setError(null)
    try {
      await api?.factoryRecover?.(taskId, {
        expectedRevision: run.revision,
        inputId: crypto.randomUUID(),
        attemptId: attempt.attemptId,
        action,
      })
      reload?.()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save your decision.")
    } finally {
      setBusy(false)
    }
  }
  const off = busy || !api?.factoryRecover
  return (
    <section
      className="fs-gate"
      aria-label={`Your decision on ${stage.displayName}`}
      data-testid="factory-stage-blocked"
      data-stage-decision
      tabIndex={-1}
    >
      <DecisionHead icon={ShieldAlertIcon}>
        {attempt.recoveryAction?.label ?? `${stage.displayName} stopped`}
      </DecisionHead>
      <p className="fs-quiet">What still fails is open below. The agent waits for you.</p>
      <div className="fs-gate-actions">
        <Button type="button" size="sm" disabled={off} onClick={() => void go("back")}>
          <WrenchIcon size={14} aria-hidden="true" />
          <span>Fix again in {backLabel}</span>
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={off}
          onClick={() => void go("retry-stage")}
        >
          <RefreshCwIcon size={14} aria-hidden="true" />
          <span>Run {stage.displayName} again</span>
        </Button>
        {error ? (
          <span className="text-[12.5px] text-[color:var(--ql-danger)]" role="alert">
            {error}
          </span>
        ) : null}
      </div>
    </section>
  )
}
