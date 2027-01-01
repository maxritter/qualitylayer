// The task `done` finishes, and what it needs before anything is proven: the session that holds it, its
// build on record, the Plan as approved, and Verify begun.

import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { type ResolvedFactoryRun, STANDARD_FACTORY_ID } from "../../factory-contracts.ts"
import { parseDoc } from "../docs/frontmatter.ts"
import type { Way } from "../engine-client/contract.ts"
import { ownStageRunning } from "../factory-runtime/stage-hold.ts"
import { leaveStageReview } from "../factory-runtime/stage-review-verdict.ts"
import { pinnedRunOf } from "../factory-runtime/stage-text.ts"
import { wayProblem, waysNow } from "../factory-runtime/ways.ts"
import { AMEND_STAGES, amendPlan, ensurePlanBaseline } from "../gate/amend.ts"
import { changedLines, readApprovedPlan } from "../gate/approved-plan.ts"
import { afterApproval } from "../next/after-approval.ts"
import { refused } from "../next/refusal.ts"
import { usable } from "../next.ts"
import { approvalFirst, wrongCheckout } from "../next-build.ts"
import { resolveBoundRepo } from "../paths.ts"
import { dropWakes } from "../run/pending-wake.ts"
import { writeStepFiles } from "../stop/step-files.ts"
import { boundSlug, sessionKey } from "../task/binding.ts"
import { advance } from "../task/machine.ts"
import { reconcile } from "../task/reconcile.ts"
import { loadTask, registerProject, resolveTask, type Task, taskDocPath } from "../task/store.ts"
import { noteBuilder, recordApprovedBuild, takeTaskHere } from "./build.ts"
import { mayMoveTo } from "./change-place.ts"
import type { DoneOptions, DoneReply } from "./types.ts"

/** The task this session finishes, in the checkout its code stands in; `say` hears what a move leaves behind. */
export async function taskAtHand(ctx: Ctx, say?: (words: string) => void): Promise<Result<Task>> {
  const repo = await resolveBoundRepo(ctx)
  if (!repo.ok) return repo
  await registerProject(ctx, repo.data)
  const session = sessionKey(ctx.env)
  const own =
    ctx.env.get("QUALITYLAYER_TASK") ||
    (session === null ? null : boundSlug(ctx, repo.data.id, session))
  // An approved task is no open one any more, and still the one this session finished.
  const over = own ? await loadTask(ctx, repo.data, own) : null
  if (over?.stage === "shipped") return ok(over)
  const seen = await resolveTask(ctx, repo.data)
  if (seen !== null && (await wrongCheckout(ctx, seen)) === null) return usable(ctx, seen)
  const named = own || (seen?.slug ?? null)
  if (named !== null)
    return takeTaskHere(ctx, repo.data, named, (task) => mayMoveTo(ctx, task, repo.data.root, say))
  return refused("No open task in this repository.", [
    { what: "a task", move: 'qualitylayer task start "<request>"' },
  ])
}

/**
 * What only a stage of the factory's own takes, given where none is at work: said, not swallowed. An
 * attempt the task knows is an earlier call said twice, and harmless.
 */
export async function strayArguments(
  ctx: Ctx,
  task: Task,
  { attemptId, output, notRun, way }: DoneOptions,
): Promise<Result<never> | null> {
  if ([attemptId, output, notRun, way].every((given) => given === undefined)) return null
  const run = await pinnedRunOf(ctx, task)
  // Said twice it would end the stage it led to.
  if (way !== undefined && ownStageRunning(run) === null && (!run || waysNow(run).length === 0))
    return refused("There is no choice of ways here now, so nothing was ended.", [
      { what: "where the task is", move: "qualitylayer next" },
    ])
  if (attemptId === undefined && output === undefined && notRun === undefined) return null
  const known = run?.attempts.some((attempt) => attempt.attemptId === attemptId) === true
  if (known || ownStageRunning(run) !== null) return null
  return refused(
    "`--attempt`, `--output` and `--not-run` belong to a stage of the factory's own, and none is at work.",
    [
      { what: "what is missing, and who still reads", move: "qualitylayer done" },
      {
        what: "a reviewer that does not answer, or anything else that cannot be done",
        move: 'qualitylayer done --leave "<id>" --why "<why>"',
      },
    ],
  )
}

/** `--leave` while a stage of the factory's own is at work names one of its reviewers; null anywhere else. */
export async function leaveInStage(
  ctx: Ctx,
  task: Task,
  leave: DoneOptions["leave"],
): Promise<Result<unknown> | null> {
  if (leave === undefined || ownStageRunning(await pinnedRunOf(ctx, task)) === null) return null
  return leaveStageReview(ctx, task, leave.what.trim().replace(/^review:/, ""), leave.why.trim())
}

/** The reply for a task no `done` can move: not approved yet, or over. */
export async function atAnotherStage(ctx: Ctx, task: Task): Promise<Result<DoneReply> | null> {
  if (task.stage === "plan") return approvalFirst(ctx, task)
  if (task.stage === "shipped")
    return ok({
      task: task.slug,
      kind: "ready",
      // It also names what was changed after the approval: that went by nobody.
      say: (await afterApproval(ctx, task)).message,
    })
  return task.stage === "implement" || task.stage === "verify"
    ? null
    : refused(`${task.slug} is ${task.stage}.`, [
        { what: "a task", move: 'qualitylayer task start "<request>"' },
      ])
}

/** The build of a factory that goes on one of several ways, left by the one the agent named. */
async function leaveBuild(ctx: Ctx, task: Task, run: ResolvedFactoryRun, way: Way | undefined) {
  const attemptId = run.executingAttemptId ?? ""
  const problem = wayProblem(
    run,
    run.pinnedSpec.blueprint.stages[run.executingStageId ?? ""] ?? null,
    way,
  )
  const moved =
    problem === null
      ? await advance(ctx, task, {
          inputId: `complete:${attemptId}`,
          expectedRevision: run.revision,
          event: { type: "stage.completed", attemptId, way },
        })
      : { ok: false as const, message: problem }
  if (!moved.ok) return err({ code: "bad_args", message: moved.message })
  return ok((await loadTask(ctx, { root: task.repoRoot, id: task.repoId }, task.slug)) ?? task)
}

/** The build is over: Verify, or the stage a factory put between. */
export async function toVerify(ctx: Ctx, task: Task, way?: Way): Promise<Result<Task>> {
  if (task.stage === "verify") return ok(task)
  const run = await pinnedRunOf(ctx, task)
  const advanced =
    run !== null && waysNow(run).length > 0
      ? await leaveBuild(ctx, task, run, way)
      : await advance(ctx, task, "tasks_complete")
  // A request that sent the change back here has been worked: its wake has nothing left to say.
  if (!advanced.ok) return advanced
  await dropWakes(ctx, task, "build-done", ({ kind }) => kind === "gate-changes")
  await writeStepFiles(ctx, advanced.data)
  return advanced
}

const CHECKS_LINE = /^[-+] \*\*Project checks:\*\*/i

/**
 * Which command checks the change is no part of what was agreed: where the Plan differs in its checks alone,
 * they run as they stand, on record, and the person's review names each that was changed (`changedChecks`).
 */
export async function checksAsWritten(ctx: Ctx, task: Task): Promise<null> {
  const approved = AMEND_STAGES.includes(task.stage) ? await readApprovedPlan(ctx, task) : null
  if (approved === null) return null
  const { body } = parseDoc(await ctx.fs.readFile(taskDocPath(task, "plan")).catch(() => ""))
  const lines = changedLines(approved, body)
  if (lines.length > 0 && lines.every((line) => CHECKS_LINE.test(line)))
    await amendPlan(ctx, task, {
      by: "agent",
      note: `The project checks changed: ${lines.join(" ")}`,
    })
  return null
}

/**
 * The step the App shows follows the work: the first proof of a finished part is Verify's. A factory of the
 * person's own ends its stages with `done`.
 */
export async function followWork(ctx: Ctx, task: Task): Promise<Task> {
  const run = task.stage === "implement" ? await pinnedRunOf(ctx, task) : null
  if (task.stage !== "implement" || (run !== null && run.factoryId !== STANDARD_FACTORY_ID))
    return task
  const moved = await toVerify(ctx, task)
  return moved.ok ? moved.data : task
}

/** What a task needs before anything is proven: its build on record, and the Plan as approved. */
export async function ready(ctx: Ctx, task: Task): Promise<Result<unknown>> {
  await recordApprovedBuild(ctx, task)
  await noteBuilder(ctx, task)
  const checked = await reconcile(ctx, task)
  if (!checked.ok) return checked
  await ensurePlanBaseline(ctx, task)
  return ok(true)
}
