// `build start` verb and shared decision/readiness guards.

import { join } from "node:path"
import { type Ctx, ok, type Result } from "../ctx.ts"
import { LOGS } from "./docs/names.ts"
import { factoryStageCompass } from "./factory-runtime/stage-compass.ts"
import { ensurePlanBaseline } from "./gate/amend.ts"
import { within } from "./gate/build-paths.ts"
import {
  FINAL,
  type GateFile,
  type GateOutcome,
  invalidateGate,
  pendingDecision,
  readGate,
  reopenVerify,
  settle,
} from "./gate/gate.ts"
import { readBuildStart } from "./git/build-start.ts"
import { ownPaths } from "./git/task-change.ts"
import { otherBuildLead, readBuildLead } from "./next/build-lead.ts"
import { buildStart } from "./next/implement.ts"
import { actionable, refused } from "./next/refusal.ts"
import { BUILD_STAGES, base, type NextPayload } from "./next/shared.ts"
import { adoptPlan } from "./next/ship.ts"
import { finish, START_MOVE, taskOf } from "./next.ts"
import { onceText, stepPhaseText } from "./next-once.ts"
import { buildDoneVerb, verifyVerbCmd } from "./next-verify.ts"
import { type RepoRef, resolveRepo, taskDir } from "./paths.ts"
import { closingReadyPath, shipStatePath } from "./ship/closing-record.ts"
import { names } from "./ship/commit-stopped.ts"
import { isArchived } from "./task/archive.ts"
import { boundSlug, sessionKey } from "./task/binding.ts"
import { reconcilePickerCompletions } from "./task/picker-completion.ts"
import { reconcile } from "./task/reconcile.ts"
import {
  isCurrentLayout,
  listTasks,
  loadTask,
  readSession,
  registerProject,
  resolveTask,
  type Task,
} from "./task/store.ts"

export { buildDoneVerb, verifyVerbCmd }

type Reply = Promise<Result<NextPayload>>

function hasUnsettledPlanApproval(gate: GateFile | null): boolean {
  return (
    gate !== null && gate.target !== FINAL && gate.decision === "approved" && gate.settled !== true
  )
}

/** Whether the person approved this task's Plan: applied already, or decided and not applied yet. */
async function planApproved(ctx: Ctx, task: Task): Promise<boolean> {
  if (task.stage === "plan") return hasUnsettledPlanApproval(await readGate(ctx, task))
  // A factory's own stage before its Plan (Bugfix's Reproduce) is kept as `implement` too.
  return task.stage === "implement" && (await factoryStageCompass(ctx, task)) === null
}

/** An approved Plan whose build no session but `mine` leads. */
export async function waitsForBuild(ctx: Ctx, task: Task, mine: string | null): Promise<boolean> {
  if (!isCurrentLayout(task) || (await isArchived(ctx, task))) return false
  if (!(await planApproved(ctx, task))) return false
  const lead = await readBuildLead(ctx, task)
  return lead === null || lead.session === mine
}

/**
 * The task `build start` without a task name builds: the one approved Plan whose build no other
 * session leads; several are listed, each with the command that builds it.
 */
export async function approvedPlan(ctx: Ctx, repo: RepoRef): Promise<Result<Task>> {
  if ((ctx.env.get("QUALITYLAYER_TASK") ?? "") !== "") return taskOf(ctx, repo)
  const mine = sessionKey(ctx.env)
  const waiting: Task[] = []
  for (const task of await listTasks(ctx, repo)) {
    if (await waitsForBuild(ctx, task, mine)) waiting.push(task)
  }
  const [only] = waiting
  if (waiting.length === 1 && only !== undefined) return ok(only)
  if (waiting.length > 1) {
    return refused(
      `${waiting.length} approved Plans wait for their build.`,
      waiting.map((task) => ({
        what: task.title,
        move: `qualitylayer build start --task ${task.slug}`,
      })),
    )
  }
  return taskOf(ctx, repo)
}

/**
 * A recorded decision that cannot be applied. A final approval whose reviewed papers moved is set
 * aside and the review reopened, so the agents recheck and the person approves again.
 */
async function settledRefusal(
  ctx: Ctx,
  task: Task,
  decided: GateFile,
  settled: Extract<Result<GateOutcome>, { ok: false }>,
): Promise<Result<never>> {
  if (decided.target === FINAL && settled.error.code === "validation_failed") {
    await invalidateGate(ctx, task)
    await ctx.fs.remove(closingReadyPath(task))
    await ctx.fs.remove(shipStatePath(task))
    await reopenVerify(ctx, task)
    return refused("The approved review's papers moved since the approval; the review reopens.", [
      { what: "the change rechecked", move: "qualitylayer verify recheck" },
    ])
  }
  return { ok: false, error: actionable(settled.error) }
}

/** A decision recorded but not applied yet (the App, a timeout, or a native picker), applied once, here. */
export async function applyDecision(
  ctx: Ctx,
  task: Task,
): Promise<Result<{ task: Task; outcome: GateOutcome | null }>> {
  await reconcilePickerCompletions(ctx, task).catch(() => {})
  const decided = await pendingDecision(ctx, task)
  if (decided === null) return ok({ task, outcome: null })
  const settled = await settle(ctx, task, decided)
  if (!settled.ok) return settledRefusal(ctx, task, decided, settled)
  const now = (await loadTask(ctx, { root: task.repoRoot, id: task.repoId }, task.slug)) ?? task
  return ok({ task: now, outcome: settled.data })
}

/**
 * A build lives in one checkout; say so instead of working on a stale copy. Before the build has
 * started anywhere, any checkout may start it.
 */
async function wrongCheckout(ctx: Ctx, task: Task): Promise<Result<never> | null> {
  const session = await readSession(ctx, task)
  if (session === null || session.checkout === task.repoRoot) return null
  if (!BUILD_STAGES.includes(session.phase) || !(await ctx.fs.exists(session.checkout))) return null
  if (
    task.stage === "implement" &&
    !(await ctx.fs.exists(join(taskDir(session.checkout, task.slug), LOGS.implement)))
  )
    return null
  return refused(
    `This task's build lives in ${session.checkout}.`,
    [{ what: "the build continued there", move: `cd ${session.checkout} && qualitylayer next` }],
    "wrong_checkout",
  )
}

/** What a build verb needs before it acts: the approved Plan as approved, in this checkout. */
export async function buildReady(ctx: Ctx, task: Task): Promise<Result<true>> {
  const checked = await reconcile(ctx, task)
  if (!checked.ok) return checked
  // What the person decided, remembered while the Plan is the approved one.
  await ensurePlanBaseline(ctx, task)
  return (await wrongCheckout(ctx, task)) ?? ok(true)
}

/** What a verb in a later step needs while the task is still at Plan: the person's approval. */
export async function approvalFirst(ctx: Ctx, task: Task): Promise<Result<never>> {
  const gate = await readGate(ctx, task)
  const open =
    gate !== null && gate.target !== FINAL && gate.settled !== true && gate.decision === "pending"
  return refused(`${task.slug} is at Plan: the build starts once the person approves it.`, [
    open
      ? { what: "the person's approval of the Plan", move: "qualitylayer next" }
      : { what: "the Plan's gate, open", move: "qualitylayer gate open plan" },
  ])
}

async function buildStartStageGuard(ctx: Ctx, task: Task): Promise<Result<NextPayload> | null> {
  if (task.stage === "plan") return approvalFirst(ctx, task)
  if (task.stage === "verify" || task.stage === "shipped") {
    return ok(
      base(task, {
        already: true,
        message: `The build of ${task.slug} is done; it is in ${task.stage}.`,
      }),
    )
  }
  return task.stage !== "implement" ? refused(`${task.slug} is ${task.stage}.`, [START_MOVE]) : null
}

async function runBuildStartForTask(ctx: Ctx, task: Task): Reply {
  const blocked = await buildStartStageGuard(ctx, task)
  if (blocked !== null) return blocked
  const ready = await buildReady(ctx, task)
  if (!ready.ok) return ready
  // Another session leads this build: without the task's name this session does not take it over.
  if (
    (ctx.env.get("QUALITYLAYER_TASK") ?? "") === "" &&
    (await otherBuildLead(ctx, task)) !== null
  ) {
    return refused(
      `Another session owns the build of ${task.slug}; nothing was taken over. Ask the person before taking over an active build, or check its progress without taking ownership.`,
      [{ what: "check its progress without taking ownership", move: "qualitylayer next" }],
    )
  }
  const started = await buildStart(ctx, task)
  return started.ok
    ? ok(
        await onceText(ctx, task, "implement", started.data, {
          setAlready: false,
          baseText: stepPhaseText(task, "implement"),
        }),
      )
    : started
}

/** The task whose build this checkout starts, or why no build starts here yet. */
async function taskToBuild(
  ctx: Ctx,
  repo: RepoRef,
): Promise<Result<{ task: Task; moved: boolean }>> {
  // The checkout that builds holds the Plan: bring it from the one that has it when it is missing
  // here, or when only an old copy is.
  const seen = await resolveTask(ctx, repo)
  let moved = false
  if (seen === null || (await wrongCheckout(ctx, seen)) !== null) {
    const session = sessionKey(ctx.env)
    const requested =
      ctx.env.get("QUALITYLAYER_TASK") ||
      (session === null ? null : boundSlug(ctx, repo.id, session))
    const adopted = await adoptPlan(ctx, repo, requested)
    if (!adopted.ok) return adopted
    moved = adopted.data
  }
  // A factory's own stage (Bugfix's Reproduce) comes before any build: say so, not "the Plan changed".
  const current = await resolveTask(ctx, repo)
  const own = current === null ? null : await factoryStageCompass(ctx, current)
  if (own !== null)
    return refused(
      `No build yet. ${own.message}`,
      own.moves.map((move) => ({ what: move.does, move: move.command })),
    )
  const picked = await approvedPlan(ctx, repo)
  return picked.ok ? ok({ task: picked.data, moved }) : picked
}

/** The first reply of a build that moved here: what starts again, before what comes next. */
async function movedReply(
  ctx: Ctx,
  task: Task,
  reply: Result<NextPayload>,
): Promise<Result<NextPayload>> {
  if (!reply.ok) return reply
  const { message, already: _, ...rest } = reply.data
  const { planned } = await ownPaths(ctx, task)
  const staged = ((await readBuildStart(ctx, task))?.staged ?? []).filter(
    (path) => !within(planned.local, path),
  )
  const loose =
    staged.length === 0
      ? ""
      : ` Nothing says who staged ${names(staged)}: that stays out of this task's commit. When this build made it, name it under a card's **Files**.`
  const lives = `${task.slug} now lives in ${task.repoRoot}. Its change is measured from where this branch began; its checks and reviews start again here. Run a card of another repository's worktree with \`--repo <that worktree>\`.${loose}`
  return ok({
    ...rest,
    message: task.stage === "implement" && message ? `${lives} ${message}` : lives,
    ...(task.stage === "verify" ? { then_do: "qualitylayer brief verify" } : {}),
  })
}

/** `build start [--task <task>]`: this session takes the approved Plan's build. */
export async function buildStartVerb(ctx: Ctx): Reply {
  const repo = await resolveRepo(ctx)
  if (!repo.ok) return repo
  await registerProject(ctx, repo.data)
  const picked = await taskToBuild(ctx, repo.data)
  if (!picked.ok) return picked
  const applied = await applyDecision(ctx, picked.data.task)
  if (!applied.ok) return finish(ctx, picked.data.task, "build start", applied)
  const { task } = applied.data
  const started = await runBuildStartForTask(ctx, task)
  const reply = picked.data.moved ? await movedReply(ctx, task, started) : started
  return finish(ctx, task, "build start", reply)
}
