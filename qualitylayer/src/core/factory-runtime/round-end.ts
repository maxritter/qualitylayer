// How a round ends: at its own end, stopped on the way, or closed by the next tick when its process died.

import { readdir, readFile, rm } from "node:fs/promises"
import { join, sep } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { resolveRepo } from "../paths.ts"
import { recordLiveness } from "../process-info.ts"
import { deleteTask, setArchived } from "../task/archive.ts"
import { advance } from "../task/machine.ts"
import { loadTask, type Task } from "../task/store.ts"
import { backgroundEnd, runIsOver } from "./background.ts"
import { factoryRunsDir } from "./paths.ts"
import type { RoundPlan } from "./round-stage.ts"
import { listFactoryRuns } from "./run-index.ts"
import { changeSchedulerEntry, type RoundAtWork } from "./scheduler-state.ts"
import { keepOnAttempt } from "./stage-reviews.ts"
import { pinnedRunOf } from "./stage-text.ts"

type Trigger = Pick<RoundPlan, "ref" | "automationId">

export const holdRound = (
  ctx: Ctx,
  { ref, automationId }: Trigger,
  round: RoundAtWork | undefined,
) => changeSchedulerEntry(ctx, ref, automationId, (kept) => ({ ...kept, round }))

/** The task as it stands now: every stage may move it to another step. */
export const reloaded = (ctx: Ctx, { repoRoot, repoId, slug }: Task) =>
  loadTask(ctx, { root: repoRoot, id: repoId }, slug)

/** The agents a dead round left at work, by the file each one's starter wrote beside its folder. */
async function endLeftAgents(root: string): Promise<void> {
  for (const name of await readdir(root).catch(() => [])) {
    const text = await readFile(join(root, name, "agent.pid"), "utf8").catch(() => null)
    if (text === null) continue
    try {
      const { pgid, started } = JSON.parse(text) as { pgid: number; started: string }
      const live = recordLiveness({ pid: pgid, procStart: started }) === "live"
      if (live && Number.isInteger(pgid) && pgid > 1) process.kill(-pgid, "SIGKILL")
    } catch {
      // It ended meanwhile, or the file was cut off: nothing to end.
    }
  }
}

/** The round's folder, with the worktrees Git still knows in it. */
async function removeFolder(ctx: Ctx, repoRoot: string, root: string): Promise<void> {
  const listed = await ctx.git.run(repoRoot, ["worktree", "list", "--porcelain"], { fresh: true })
  const trees = listed.stdout
    .split("\n")
    .flatMap((line) => (line.startsWith(`worktree ${root}${sep}`) ? [line.slice(9)] : []))
  for (const tree of trees)
    await ctx.git.run(repoRoot, ["worktree", "remove", "--force", "--force", tree], { fresh: true })
  await rm(root, { recursive: true, force: true })
}

/**
 * Ends a round: one that stopped on the way says where and why under Runs and on its trigger, its
 * documents leave the repository, and nothing of it stays behind.
 */
export async function endRound(
  ctx: Ctx,
  started: Task,
  { ref, automationId, root }: Trigger & { root: string },
  why: string | null,
): Promise<void> {
  const task = (await reloaded(ctx, started)) ?? started
  const run = await pinnedRunOf(ctx, task)
  const attempt = run?.attempts.find(({ attemptId }) => attemptId === run.executingAttemptId)
  if (run && !runIsOver(run)) {
    const words = `The round stopped here. ${why ?? ""}`.trim()
    if (attempt)
      await keepOnAttempt(ctx, task, attempt.attemptId, {
        output: [attempt.output, words].filter(Boolean).join("\n\n"),
      })
    await advance(ctx, task, "user_abandoned")
  }
  await backgroundEnd(task)
  await removeFolder(ctx, task.repoRoot, root)
  await changeSchedulerEntry(ctx, ref, automationId, ({ round, ...kept }) => ({
    ...kept,
    ...(round && round.task !== task.slug ? { round } : {}),
    ...(why === null ? {} : { lastOutcome: "failed" as const, lastError: why }),
  }))
}

/** Whether the trigger's round is still at work; one whose process is gone is closed here. */
export async function roundGoesOn(
  ctx: Ctx,
  trigger: Trigger & { checkoutRoot: string },
  round: RoundAtWork,
): Promise<boolean> {
  if (recordLiveness(round) !== "dead") return true
  await endLeftAgents(round.root)
  const repoCtx: Ctx = { ...ctx, env: { ...ctx.env, cwd: () => trigger.checkoutRoot } }
  const repo = await resolveRepo(repoCtx)
  const task = repo.ok ? await loadTask(repoCtx, repo.data, round.task) : null
  if (task === null) await holdRound(ctx, trigger, undefined)
  else
    await endRound(
      repoCtx,
      task,
      { ...trigger, root: round.root },
      "Its process ended before the round was done.",
    )
  return false
}

/** Rounds one trigger keeps under Runs, about 35 KB each: an hourly one with work every time, over a week. */
const ROUNDS_KEPT = 200

/** Drops a trigger's oldest rounds past that number, with their records. */
export async function dropOldRounds(ctx: Ctx, task: Task, trigger: Trigger): Promise<void> {
  const { projectId } = trigger.ref
  const rounds = (await listFactoryRuns(ctx, trigger.ref)).filter(
    (run) =>
      run.trigger.kind === "automation" &&
      run.trigger.automationId === trigger.automationId &&
      runIsOver(run),
  )
  for (const { runId, taskSlug } of rounds.slice(ROUNDS_KEPT)) {
    const old = taskSlug ? await reloaded(ctx, { ...task, slug: taskSlug }) : null
    if (old === null) continue
    await setArchived(ctx, old, true)
    const gone = await deleteTask(ctx, old)
    if (gone.ok) await ctx.fs.remove(join(factoryRunsDir(ctx, projectId), `${runId}.index.json`))
  }
}
