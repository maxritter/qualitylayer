// `qualitylayer done`: the one command after the build. It runs what QualityLayer proves itself, says
// what is missing, hands out the reviewers that are due and opens the person's review. Called again it
// repeats only what is older than the code.

import { type Ctx, ok, type Result } from "../../ctx.ts"
import { factoryStageCompass } from "../factory-runtime/stage-compass.ts"
import { doneOwnStage } from "../factory-runtime/stage-done.ts"
import { ensurePlanBaseline } from "../gate/amend.ts"
import { reopenVerify } from "../gate/gate.ts"
import { ANSWER_WAIT, outsideApp } from "../gate/outside-wait.ts"
import { personNeeds, readNeeds } from "../need/need.ts"
import { refused } from "../next/refusal.ts"
import { usable } from "../next.ts"
import { applyDecision, approvalFirst, wrongCheckout } from "../next-build.ts"
import { resolveBoundRepo } from "../paths.ts"
import { dropWakes } from "../run/pending-wake.ts"
import { boundSlug, sessionKey } from "../task/binding.ts"
import { advance } from "../task/machine.ts"
import { openQuestions } from "../task/question.ts"
import { reconcile } from "../task/reconcile.ts"
import { registerProject, resolveTask, type Task } from "../task/store.ts"
import { readVerifyMode } from "../task/verify-mode.ts"
import { noteBuilder, recordApprovedBuild, takeTaskHere } from "./build.ts"
import { leaveOpen } from "./leave.ts"
import { missingItems } from "./missing.ts"
import { openReview } from "./open-review.ts"
import { pointStates } from "./points.ts"
import { prove } from "./proof.ts"
import type { DoneOptions, DoneReply, MissingItem } from "./types.ts"

const DONE = "qualitylayer done"

/** The task this session finishes, in the checkout its code stands in. */
export async function taskAtHand(ctx: Ctx): Promise<Result<Task>> {
  const repo = await resolveBoundRepo(ctx)
  if (!repo.ok) return repo
  await registerProject(ctx, repo.data)
  const seen = await resolveTask(ctx, repo.data)
  if (seen !== null && (await wrongCheckout(ctx, seen)) === null) return usable(ctx, seen)
  const session = sessionKey(ctx.env)
  const named =
    ctx.env.get("QUALITYLAYER_TASK") ||
    (session === null ? null : boundSlug(ctx, repo.data.id, session)) ||
    (seen?.slug ?? null)
  if (named !== null) return takeTaskHere(ctx, repo.data, named)
  return refused("No open task in this repository.", [
    { what: "a task", move: 'qualitylayer task start "<request>"' },
  ])
}

/** The reply for a task no `done` can move: not approved yet, or over. */
async function atAnotherStage(ctx: Ctx, task: Task): Promise<Result<DoneReply> | null> {
  if (task.stage === "plan") return approvalFirst(ctx, task)
  if (task.stage === "shipped")
    return ok({
      task: task.slug,
      kind: "ready",
      say: "The person approved this change. `qualitylayer ship` says what is left.",
    })
  return task.stage === "implement" || task.stage === "verify"
    ? null
    : refused(`${task.slug} is ${task.stage}.`, [
        { what: "a task", move: 'qualitylayer task start "<request>"' },
      ])
}

/** A factory's own stage holds the task: it is completed, or its words say what it needs. */
async function ownStage(
  ctx: Ctx,
  task: Task,
  options: DoneOptions,
): Promise<Result<DoneReply> | null> {
  const done = await doneOwnStage(ctx, task, options)
  if (done !== null) return done
  const own = await factoryStageCompass(ctx, task)
  return own === null
    ? null
    : refused(
        own.message,
        own.moves.map((move) => ({ what: move.does, move: move.command })),
      )
}

const EACH_COMMENT =
  'Do what each comment asks and answer it: `qualitylayer comments resolve <id> --answer "<what changed>"`.'

function missingReply(task: Task, missing: MissingItem[]): DoneReply {
  const one = missing.length === 1
  const words = [
    `${one ? "One thing is" : `${missing.length} things are`} missing. Fix ${one ? "it" : "them"}, with every case of the same kind, then run \`${DONE}\` again.`,
    ...(missing.some(({ id }) => id.startsWith("comment:")) ? [EACH_COMMENT] : []),
    ...(missing.some(({ id }) => id.startsWith("point:"))
      ? [
          "Show a point with `qualitylayer evidence shot <name> --url <address> --point <n>` or `qualitylayer evidence add --point <n> -- <command>`.",
        ]
      : []),
    ...(missing.some(({ leave }) => leave)
      ? [`What truly cannot be fixed: \`${DONE} --leave "<id>" --why "<why>"\`.`]
      : []),
  ]
  return { task: task.slug, kind: "missing", say: words.join(" "), missing, then: DONE }
}

/** What only the person can go on with, once everything else is done; null when nothing waits. */
async function waitingReply(ctx: Ctx, task: Task): Promise<DoneReply | null> {
  const needs = personNeeds(await readNeeds(ctx, task)).map(
    ({ for: id, what }) => `${id}: ${what} (\`qualitylayer need resolved ${id}\` closes it)`,
  )
  const asked = (await openQuestions(ctx, task))
    .filter(({ gate }) => gate === undefined)
    .map(({ question }) => question)
  if (needs.length + asked.length === 0) return null
  const wait = asked.length > 0 && outsideApp(ctx, task) ? { wait: ANSWER_WAIT } : {}
  return {
    task: task.slug,
    kind: "waiting",
    say: `Everything else is done; this waits for the person. Say so in one line, then ${"wait" in wait ? `run \`${ANSWER_WAIT}\` and` : "end your turn, and"} run \`${DONE}\` again once they answered.`,
    for: [...needs, ...asked],
    ...wait,
  }
}

/** The build is over: Verify, or the stage a factory put between. */
async function toVerify(ctx: Ctx, task: Task): Promise<Result<Task>> {
  if (task.stage === "verify") return ok(task)
  const advanced = await advance(ctx, task, "tasks_complete")
  // A request that sent the change back here has been worked: its wake has nothing left to say.
  if (advanced.ok) await dropWakes(ctx, task, "build-done", ({ kind }) => kind === "gate-changes")
  return advanced
}

/** What a task needs before anything is proven: its build on record, and the Plan as approved. */
async function ready(ctx: Ctx, task: Task): Promise<Result<unknown>> {
  await recordApprovedBuild(ctx, task)
  await noteBuilder(ctx, task)
  const checked = await reconcile(ctx, task)
  if (!checked.ok) return checked
  await ensurePlanBaseline(ctx, task)
  return ok(true)
}

export async function doneVerb(ctx: Ctx, options: DoneOptions = {}): Promise<Result<DoneReply>> {
  const found = await taskAtHand(ctx)
  if (!found.ok) return found
  const applied = await applyDecision(ctx, found.data)
  if (!applied.ok) return applied
  let { task } = applied.data
  const elsewhere = await atAnotherStage(ctx, task)
  if (elsewhere !== null) return elsewhere
  const own = await ownStage(ctx, task, options)
  if (own !== null) return own
  const prepared = await ready(ctx, task)
  if (!prepared.ok) return prepared
  const moved = await toVerify(ctx, task)
  if (!moved.ok) return moved
  task = moved.data
  const next = await ownStage(ctx, task, { entered: true })
  if (next !== null) return next
  return proveAndOpen(ctx, task, options)
}

async function proveAndOpen(
  ctx: Ctx,
  task: Task,
  options: DoneOptions,
): Promise<Result<DoneReply>> {
  // The change moved under an open review: it is checked again, and an approval already saved stands.
  if ((await readVerifyMode(ctx, task)) === "rechecking") {
    const reopened = await reopenVerify(ctx, task)
    if (reopened === null) return doneVerb(ctx, options)
    if (!reopened.ok) return reopened
  }
  const first = await prove(ctx, task)
  if (!first.ok) return first
  if (options.leave) {
    const left = await leaveOpen(ctx, task, options.leave)
    if (!left.ok) return left
  }
  const missing = await missingItems(ctx, task, first.data, await pointStates(ctx, task))
  if (missing.length > 0) return ok(missingReply(task, missing))
  const waiting = await waitingReply(ctx, task)
  return waiting === null ? openReview(ctx, task) : ok(waiting)
}
