// The project check that holds the check lock now: Verify's board says what runs.

import type { CheckProgress } from "../../../core/check-progress.ts"
import { openChecks } from "../../../core/stop/facts-words.ts"
import type { StopFacts } from "../../../core/stop/types.ts"
import type { VerifyCheck } from "../../../core/verify-activity.ts"
import type { TaskDetail } from "../../api.ts"

/** The Project checks run that holds the task's check lock now: a waiting run names no command. */
export function executingCheck(rows: readonly CheckProgress[] | undefined): CheckProgress | null {
  return rows?.filter((row) => row.scope === "all" && row.running && !row.queued).at(-1) ?? null
}

const failed = ({ outcome }: VerifyCheck) => outcome === "failed" || outcome === "timed-out"

export const failedChecks = (rows: readonly VerifyCheck[]) => rows.filter(failed).length

const redFacts = (task: Pick<TaskDetail, "stops">): StopFacts["red"] =>
  Object.values(task.stops ?? {}).flatMap(({ facts }) => facts?.red ?? [])

/** The project checks as they ran; one the review opens with although it is red says why. */
export function checkReceiptOf(
  task: Pick<TaskDetail, "stops" | "verifyActivity">,
): NonNullable<TaskDetail["verifyActivity"]>["projectChecks"] {
  const receipt = task.verifyActivity?.projectChecks
  const known = new Map(redFacts(task).map(({ name, why }) => [name, why]))
  return (
    receipt && {
      ...receipt,
      commands: receipt.commands.map((row) => {
        const why = failed(row) ? known.get(row.command) : undefined
        return why === undefined ? row : { ...row, why }
      }),
    }
  )
}

/**
 * What to say of failed checks the review opens with: red before this change, or left red with a
 * reason. Null when none failed, or one of them is still the agents' to fix.
 */
export function excusedChecks(task: Pick<TaskDetail, "stops" | "verifyActivity">): string | null {
  const rows = task.verifyActivity?.projectChecks?.commands.filter(failed) ?? []
  const known = redFacts(task)
  const red = rows.flatMap(({ command }): StopFacts["red"] => {
    const found = known.find(({ name }) => name === command)
    return found ? [found] : []
  })
  if (rows.length === 0 || red.length < rows.length) return null
  return openChecks({ checks: null, notRun: [], red }).join(", ")
}

/** Receipt outcomes stay separate from independent acceptance verdicts. */
export function projectCheckWords(rows: readonly VerifyCheck[]) {
  const failures = failedChecks(rows)
  const noun = rows.length === 1 ? "project check" : "project checks"
  if (failures > 0) return `${failures} of ${rows.length} ${noun} failed`
  const passed = rows.filter((row) => row.outcome === "passed").length
  return passed === rows.length
    ? `${passed} ${noun} passed`
    : `${passed} of ${rows.length} ${noun} passed`
}
