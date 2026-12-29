// How two red runs of one command compare: by the tests that fail, by a lint's findings, or, where the
// output names neither, by all it says.

import type { Ctx } from "../ctx.ts"
import { compareFailures, compareFindings, failingTests, sameOutput } from "./check-failures.ts"
import type { CheckRecord } from "./checks.ts"
import { COPY_NAME, checkoutsIn } from "./checks-base-links.ts"
import type { RedStanding } from "./red-checks.ts"
import type { Task } from "./task/store.ts"

/** What a log shows when its middle was cut away to stay within its budget. */
const TRIMMED = "[Earlier command output was trimmed"

/** A recorded run's output without the folder it ran in; null when it cannot be read whole. */
async function outputOf(ctx: Ctx, task: Task, record: CheckRecord): Promise<string | null> {
  if (record.log === undefined) return null
  const text = await ctx.fs.readFile(record.log).catch(() => TRIMMED)
  if (text.includes(TRIMMED)) return null
  const [start = "", ...inCopies] = text.split(`${checkoutsIn(task)}/`)
  const copied = inCopies.map((part) => part.slice(COPY_NAME + 1))
  return [start, ...copied].join("").replaceAll(`${task.repoRoot}/`, "")
}

/**
 * A run that ended the ordinary way for a failing check: it ran, did its work, exited with a small
 * failure code, and did not run out of time. A signal, a missing command or a timeout is none of
 * these, and proves nothing about which tests failed.
 */
export const ordinaryRed = (run: CheckRecord | undefined): run is CheckRecord => {
  if (!run?.ran || run.notRun !== undefined || run.timedOut === true) return false
  return run.exit !== null && run.exit > 0 && run.exit < 126
}

/** A red result and an earlier run of its command, both ended the ordinary way: how they compare. */
export async function comparedRuns(
  ctx: Ctx,
  task: Task,
  now: CheckRecord,
  base: CheckRecord,
): Promise<RedStanding> {
  const [here, there] = [await outputOf(ctx, task, now), await outputOf(ctx, task, base)]
  if (here === null || there === null) return { state: "unmatched" }
  const [tests, before] = [failingTests(here), failingTests(there)]
  const same =
    tests === null && before === null
      ? compareFindings(here, there)
      : compareFailures(tests, before)
  const alike = same.state === "open" && now.exit === base.exit && sameOutput(here, there)
  if (same.state === "known" || alike) return { state: "on_base" }
  return same.state === "fresh"
    ? { state: "new_failures", names: same.fresh, known: same.known }
    : { state: "unmatched" }
}
