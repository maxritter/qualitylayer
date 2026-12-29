// The project checks on the final source. A fix round's re-judgement does not wait for them: the
// agent runs the focused checks it chooses for the code it changed, and the reviewer rechecks only
// the points the fix touched. The person's review opens once `qualitylayer verify --json`, Verify's
// one deterministic entry, has passed the full project checks on the source that would ship. A red
// result withdraws the standing pass and goes to the agent; no red check is a question for the person.

import { fixReply } from "#engine"
import { type Ctx, ok, type Result } from "../../ctx.ts"
import { failureWords } from "../check-failures.ts"
import {
  type CheckRecord,
  checksRanSinceAsked,
  checksReadyForReview,
  noteChecksAsked,
  RED_CHECK_MOVES,
  readCheckRecords,
} from "../checks.ts"
import { readBuildRecord } from "../docs/build-log.ts"
import { projectRedState, type RedStanding } from "../red-checks.ts"
import { fixRoundsOf } from "../task/stages.ts"
import { appendEvent, readEvents, type Task } from "../task/store.ts"
import { readVerifyMode } from "../task/verify-mode.ts"
import { taskFlow } from "../task-flow.ts"
import { base, flowFields, type NextPayload } from "./shared.ts"
import { factoryGate } from "./verify-factory.ts"

/** Whether a fix round is under way: a judgement failed and the reviewer has not passed since. */
export async function inFixRound(ctx: Ctx, task: Task): Promise<boolean> {
  return fixRoundsOf(await readEvents(ctx, task)).judgeRuns > 0
}

/**
 * Whether the person's review may open on a standing pass. Null when it may. Otherwise the reply: the
 * check to run, or what to do about a red one, whatever the reviewer ruled. The checks must also have
 * run on the final source: after a fix round, and after a commit the pass carries without
 * a reviewer (the reviewer's own tests, a later test-only commit).
 */
export async function finalCheckGate(ctx: Ctx, task: Task): Promise<Result<NextPayload> | null> {
  const ready = await checksReadyForReview(ctx, task)
  const recorded = !ready && (await checksRanSinceAsked(ctx, task))
  if (!ready && !recorded) {
    await noteChecksAsked(ctx, task)
    return ok(
      base(task, {
        phase: "verify",
        command: "qualitylayer verify --json",
        message:
          "The pass stands, and no card or step has to be proven again. The page turns to the person once the project checks have passed on the final source.",
        ...flowFields(await taskFlow(ctx, task)),
        then_do: "qualitylayer verify judge",
      }),
    )
  }
  return redCheckGate(ctx, task, recorded)
}

/**
 * Null when no project check is red on the source and nothing the task's factory adds is open. A red
 * one is the agent's to fix, also when it was red before the task; one it cannot fix is recorded with
 * the reason, and the person's review opens with it red.
 * `asRecorded`: the latest runs stand for the source though it moved since (checksRanSinceAsked).
 */
export async function redCheckGate(
  ctx: Ctx,
  task: Task,
  asRecorded = false,
): Promise<Result<NextPayload> | null> {
  const { red, excused } = await projectRedState(ctx, task, undefined, asRecorded)
  const [first] = red
  if (first !== undefined) return withdraw(ctx, task, first, excused.standing.get(first))
  const before = [...excused.standing]
    .filter(([, found]) => found.state === "on_base" && found.reason === undefined)
    .map(([check]) => check)
  // A review that is open already stays with the person.
  if (before.length === 0 || (await readVerifyMode(ctx, task)) === "yours")
    return factoryGate(ctx, task)
  return ok(
    base(task, {
      phase: "verify",
      message: `The task did not break ${before.map((check) => `\`${check.command}\``).join(", ")}, and it is still yours to fix. ${RED_CHECK_MOVES}`,
      ...flowFields(await taskFlow(ctx, task)),
      then_do: "qualitylayer verify judge",
    }),
  )
}

function howItEnded(red: CheckRecord): string {
  if (red.timedOut === true)
    return "ran out of time, so it proves nothing yet: split it, make it faster, or give it more time with `QUALITYLAYER_CHECK_TIMEOUT_MS=<up to 7200000> qualitylayer check all`"
  return red.exit === null ? "stopped without an exit result" : `exited ${red.exit}`
}

/** What the comparison with the task's base says of a red check, for the agent. */
function againstBaseWords(standing: RedStanding | undefined): string {
  if (standing?.state === "unmatched")
    return " It is red on the task's base too, but its output does not show that it is the same failure."
  if (standing?.state !== "new_failures") return ""
  const known = standing.known > 0 ? `; ${standing.known} more also fail on the base` : ""
  return ` ${failureWords(standing.names)}${known}.`
}

/** A red result on the final source: the pass no longer stands, and the agent has a fix round. */
async function withdraw(
  ctx: Ctx,
  task: Task,
  red: CheckRecord,
  standing: RedStanding | undefined,
): Promise<Result<NextPayload>> {
  const seen = (await readCheckRecords(ctx, task)).length
  const again = (await readEvents(ctx, task)).findLast(
    (e) => e.event === "verify_withdrawn" && e.iteration === task.iterations,
  )
  if (again?.seen !== seen)
    await appendEvent(ctx, task, {
      event: "verify_withdrawn",
      iteration: task.iterations,
      command: red.command,
      seen,
    })
  const build = await fixReply(
    ctx,
    task,
    await taskFlow(ctx, task),
    await readBuildRecord(ctx, task),
  )
  return ok({
    ...build,
    message: `The project checks failed on the final source: \`${red.command}\` ${howItEnded(red)}${red.log ? ` (log: ${red.log})` : ""}.${againstBaseWords(standing)} ${RED_CHECK_MOVES}`,
    // It rechecks a change, and turns to the person where the pass still stands.
    then_do: "qualitylayer verify judge",
  })
}
