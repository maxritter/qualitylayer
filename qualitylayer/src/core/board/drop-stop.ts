// A part the person dropped while it is built: the session QualityLayer started for it is stopped, its copy and
// changes stay. One the person started themselves is theirs to end.

import type { Ctx } from "../../ctx.ts"
import { outsideLead } from "../handoff/outside.ts"
import { readLive } from "../live/read.ts"
import type { RepoRef } from "../paths.ts"
import type { RunRecord } from "../run/contracts.ts"
import { clearPendingHandover } from "../run/promote-build.ts"
import { listRuns } from "../run/registry.ts"
import { belongsToTask, stopRun } from "../run/task-stop.ts"
import { agentGone } from "../task/asked-there.ts"
import { boardStartOf, ENDED } from "./card-session.ts"
import { linkedTask } from "./progress.ts"
import type { BoardCard } from "./types.ts"

type Repo = Pick<RepoRef, "id" | "root">

/** The Board started it, or the App did for its build once the Plan was approved. */
function startedFor(repo: Repo, { id, task }: BoardCard, run: RunRecord): boolean {
  const from = boardStartOf(run)
  const board = from?.project === repo.id && from.card === id
  return board || run.idempotencyKey.startsWith(`fresh-build:${task}:`)
}

const liveRuns = (ctx: Ctx, task: string): RunRecord[] =>
  listRuns(ctx.home).filter((run) => belongsToTask(run, task) && !ENDED.includes(run.status))

/** The sessions that still work on the part, each in words with what ends it. */
async function atWorkOn(
  ctx: Ctx,
  repo: Repo,
  { task: ref, remote }: BoardCard,
  which: (run: RunRecord) => boolean = () => true,
): Promise<string[]> {
  if (remote) return [`its session on ${remote.machine}`]
  const task = ref ? await linkedTask(ctx, repo, ref) : null
  if (!ref || task === null) return []
  const inApp = liveRuns(ctx, ref)
    .filter(which)
    .map(({ id }) => `session ${id} (\`qualitylayer sessions stop ${id}\`)`)
  const outside = (await outsideLead(ctx, task)) !== null
  const gone = agentGone(await readLive(ctx, task).catch(() => null), ctx.clock.now())
  return outside && !gone ? [...inApp, "the session the person started in their own window"] : inApp
}

/** Whether the part goes on in a session no drop stops; one QualityLayer started may be stopping right now. */
export const worksOnUnstopped = async (ctx: Ctx, repo: Repo, part: BoardCard): Promise<boolean> =>
  (await atWorkOn(ctx, repo, part, (run) => !startedFor(repo, part, run))).length > 0

/** Stops what QualityLayer started for the dropped part, and says in one line what became of it; "" for nothing. */
export async function stopDropped(ctx: Ctx, repo: Repo, part: BoardCard): Promise<string> {
  const { id, task: ref, remote } = part
  if (remote)
    return `${id} is dropped. It is built on ${remote.machine}, and nothing was stopped there.`
  if (!ref) return ""
  // A planner whose approved Plan goes to a fresh build would start that build as it ends.
  for (const run of listRuns(ctx.home)) if (belongsToTask(run, ref)) clearPendingHandover(ctx, run)
  const own = liveRuns(ctx, ref).filter((run) => startedFor(repo, part, run))
  const failed: string[] = []
  for (const run of own)
    await stopRun(ctx, ref, run).catch((cause: unknown) =>
      failed.push(cause instanceof Error ? cause.message : String(cause)),
    )
  const left = await atWorkOn(ctx, repo, part)
  const task = await linkedTask(ctx, repo, ref)
  return [
    `${id} is dropped.`,
    own.length > failed.length ? "Its agent was stopped." : "",
    failed.length > 0 ? `Its agent could not be stopped: ${failed.join(" ")}.` : "",
    left.length > 0 ? `Still running: ${left.join(" and ")}.` : "",
    `Its changes stay as they are${task ? ` in ${task.repoRoot}` : ""}; \`qualitylayer board show ${id}\` shows it.`,
  ]
    .filter(Boolean)
    .join(" ")
}
