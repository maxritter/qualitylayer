// `qualitylayer done`: the one command after the build. It runs what QualityLayer proves itself, says
// what is missing, hands out the reviewers that are due and opens the person's review. Called again it
// repeats only what is older than the code.

import { type Ctx, ok, type Result } from "../../ctx.ts"
import { didNotRun, shortReason } from "../code-quality/scanners/not-run.ts"
import { doneOwnStage } from "../factory-runtime/stage-done.ts"
import { ensurePlanBaseline } from "../gate/amend.ts"
import { reopenVerify } from "../gate/gate.ts"
import { ANSWER_WAIT, outsideApp } from "../gate/outside-wait.ts"
import { FILE_LEFT } from "../git/left-out.ts"
import { taskFiles } from "../git/task-change.ts"
import { refused } from "../next/refusal.ts"
import { usable } from "../next.ts"
import { applyDecision, approvalFirst, wrongCheckout } from "../next-build.ts"
import { waitsForPerson } from "../open-items.ts"
import { resolveBoundRepo } from "../paths.ts"
import { dropWakes } from "../run/pending-wake.ts"
import { notedPage } from "../stop/reply.ts"
import { writeStepFiles } from "../stop/step-files.ts"
import { finalStop } from "../stop/stops.ts"
import { boundSlug, sessionKey } from "../task/binding.ts"
import { advance } from "../task/machine.ts"
import { reconcile } from "../task/reconcile.ts"
import { loadTask, registerProject, resolveTask, type Task } from "../task/store.ts"
import { readVerifyMode } from "../task/verify-mode.ts"
import { noteBuilder, recordApprovedBuild, takeTaskHere } from "./build.ts"
import { leaveOpen } from "./leave.ts"
import { missingItems, openPoints } from "./missing.ts"
import { openReview } from "./open-review.ts"
import { type Proven, prove } from "./proof.ts"
import { leftOf, type ReviewState, review, reviewersDue } from "./reviewers.ts"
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

/** What a factory's own stages say; null, with the task as they left it, once a Standard step holds it. */
async function ownStages(
  ctx: Ctx,
  task: Task,
  options: DoneOptions,
): Promise<{ reply: Result<DoneReply> | null; task: Task }> {
  const reply = await doneOwnStage(ctx, task, options)
  const now = await loadTask(ctx, { root: task.repoRoot, id: task.repoId }, task.slug)
  return { reply, task: now ?? task }
}

const EACH_COMMENT =
  'Do what each comment asks and answer it: `qualitylayer comments resolve <id> --answer "<what changed>"`.'

/** The result's page where it is broken or older than the code; nothing without one. */
async function pageItem(ctx: Ctx, task: Task): Promise<MissingItem[]> {
  const page = await notedPage(ctx, task, await finalStop(ctx, task), { agentOnly: true })
  return page === null || page.words === "" || (await leftOf(ctx, task)).has("page")
    ? []
    : [{ id: "page", what: page.words, leave: true }]
}

/** The scans that could not run, each with why. */
const unchecked = ({ report }: Proven): string[] =>
  report.security
    .filter(didNotRun)
    .map(({ name, notChecked }) => `${name} (${shortReason(notChecked[0]?.reason ?? "unknown")})`)

function missingReply(task: Task, missing: MissingItem[]): DoneReply {
  const one = missing.length === 1
  const words = [
    `${one ? "One thing is" : `${missing.length} things are`} missing. Fix ${one ? "it" : "them"}, with every case of the same kind, then run \`${DONE}\` again: it repeats each check and each proof that is older than the code itself.`,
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

/** The reviewers to start and those at work; null once everybody has answered. */
function reviewReply(
  task: Task,
  { start, atWork, how, why }: ReviewState,
  page: readonly MissingItem[],
): DoneReply | null {
  if (start.length + atWork.length === 0) return null
  const names = start.map(({ name }) => name).join(", ")
  const words = [
    ...(start.length > 0
      ? [
          `The checks are done. Now someone who did not write the change reads it${why ? `: ${why}` : ""}. Start ${start.length > 1 ? "all of these side by side" : "this one"}: ${names}. ${how}`,
        ]
      : ["Still reading. If a helper of yours is gone, start a fresh one with the same brief."]),
    "Meanwhile finish the result's page where one is worth it, and leave the code alone.",
    ...page.map(({ what }) => what),
    `Once they have ended, run \`${DONE}\` again.`,
  ]
  return { task: task.slug, kind: "review", say: words.join(" "), start, atWork, then: DONE }
}

/** What only the person can go on with, once everything else is done; null when nothing waits. */
async function waitingReply(ctx: Ctx, task: Task): Promise<DoneReply | null> {
  const open = await waitsForPerson(ctx, task)
  if (open.length === 0) return null
  const asked = open.filter(({ source }) => source === "question")
  const wait = asked.length > 0 && outsideApp(ctx, task) ? { wait: ANSWER_WAIT } : {}
  return {
    task: task.slug,
    kind: "waiting",
    say: `Everything else is done; this waits for the person. Say so in one line, then ${"wait" in wait ? `run \`${ANSWER_WAIT}\` and` : "end your turn, and"} run \`${DONE}\` again once they answered.`,
    for: open.map(({ id, source, text }) =>
      source === "need" ? `${text} (\`qualitylayer need resolved ${id}\` closes it)` : text,
    ),
    ...wait,
  }
}

/** The build is over: Verify, or the stage a factory put between. */
async function toVerify(ctx: Ctx, task: Task): Promise<Result<Task>> {
  if (task.stage === "verify") return ok(task)
  const advanced = await advance(ctx, task, "tasks_complete")
  // A request that sent the change back here has been worked: its wake has nothing left to say.
  if (!advanced.ok) return advanced
  await dropWakes(ctx, task, "build-done", ({ kind }) => kind === "gate-changes")
  await writeStepFiles(ctx, advanced.data)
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
  // A factory's own stage may stand before its Plan is approved, so it is asked first.
  const { reply, task } = await ownStages(ctx, applied.data.task, options)
  if (reply !== null) return reply
  const elsewhere = await atAnotherStage(ctx, task)
  if (elsewhere !== null) return elsewhere
  const prepared = await ready(ctx, task)
  if (!prepared.ok) return prepared
  const moved = await toVerify(ctx, task)
  if (!moved.ok) return moved
  const next = await ownStages(ctx, moved.data, { entered: true })
  return next.reply ?? proveAndOpen(ctx, next.task, options)
}

async function proveAndOpen(
  ctx: Ctx,
  task: Task,
  options: DoneOptions,
): Promise<Result<DoneReply>> {
  // A file left out is no part of what is proven below.
  const { leave, ...rest } = options
  if (leave?.what.trim().startsWith(FILE_LEFT)) {
    const left = await leaveOpen(ctx, task, leave)
    return left.ok ? proveAndOpen(ctx, task, rest) : left
  }
  // The change moved under an open review, or files came after it: all of it is checked again, and an
  // approval already saved stands.
  const { out } = await taskFiles(ctx, task)
  if (out.some(({ as }) => as === "late") || (await readVerifyMode(ctx, task)) === "rechecking") {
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
  // What a command finds is fixed first: nobody reads a change that is about to move.
  const found = await missingItems(ctx, task, first.data)
  if (found.length > 0) {
    // Without a reviewer the points are the agent's to show: they are named at once.
    const read = (await reviewersDue(ctx, task)).seats.length > 0
    const all = read ? found : await openPoints(ctx, task, found)
    return ok(missingReply(task, [...all, ...(await pageItem(ctx, task))]))
  }
  const read = await review(ctx, task)
  if (!read.ok) return read
  const reading = reviewReply(task, read.data, await pageItem(ctx, task))
  if (reading !== null) return ok(reading)
  const missing = await openPoints(ctx, task, read.data.open)
  if (missing.length > 0)
    return ok(missingReply(task, [...missing, ...(await pageItem(ctx, task))]))
  const page = await pageItem(ctx, task)
  if (page.length > 0) return ok(missingReply(task, page))
  const waiting = await waitingReply(ctx, task)
  return waiting === null ? openReview(ctx, task, unchecked(first.data)) : ok(waiting)
}
