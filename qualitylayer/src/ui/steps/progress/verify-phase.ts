// Which phase Verify is in: what its lanes, its rounds and the question the person holds say together.

import type { LaneRow } from "../../../core/pages/lanes.ts"
import type { TaskDetail } from "../../api.ts"

export type VerifyPhase = "checking" | "fixing" | "rechecking" | "decision" | "verified"

/** The exit question waits when a Verify exit was recorded and the person has not answered it. */
function exitPending(events: readonly Record<string, unknown>[]): boolean {
  const at = events.findLastIndex((event) => event.event === "verify_exit")
  if (at < 0) return false
  return !events
    .slice(at + 1)
    .some(
      (event) =>
        event.event === "fix_round_asked" ||
        (event.event === "plan_amended" && event.by === "user"),
    )
}

export function resolveVerifyPhase(
  task: TaskDetail,
  lanes: readonly LaneRow[],
  active: boolean,
  fixingMode: boolean,
  judgeRuns: number,
): VerifyPhase {
  if (!active) return "verified"
  if (task.question !== null && exitPending(task.events)) return "decision"
  // A judge at work after a fix round rechecks it: the fix round is over, whatever the mode still says
  // until QualityLayer reads the judge's verdicts.
  const judging = judgeRuns > 0 && lanes.some((l) => l.id === "judge" && l.state === "running")
  const fixing =
    (fixingMode && !judging) || lanes.some((l) => l.id === "fix" && l.state === "running")
  if (fixing) return "fixing"
  return judgeRuns > 0 ? "rechecking" : "checking"
}
