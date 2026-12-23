import "../start-model.css"
import { intentReasonText, isNoProgressHalt, type RunIntent } from "../../core/run/contracts.ts"

/**
 * Why the build's agent stopped, in its window. A stop the person asked for, an answered question and a
 * halted auto-continue end with their next message and are said calmly; any other blocker is a red alert.
 */
export function RunIntentNote({
  intent,
  fallback,
  framed = false,
}: {
  intent: RunIntent
  fallback: string
  /** The framed window note; the recovery card shows the bare line. */
  framed?: boolean
}) {
  const paused = isNoProgressHalt(intent) || intent.state !== "blocked"
  return (
    <p
      className={framed ? (paused ? "q-run-note" : "q-run-error") : undefined}
      role={paused ? "status" : "alert"}
      data-intent={paused ? "paused" : "blocked"}
    >
      {intentReasonText(intent) || fallback}
    </p>
  )
}
