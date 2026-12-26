// Ship landing verb and post-decision wait transitions (`ship`, `afterDecision`).

import { type Ctx, ok, type Result } from "../ctx.ts"
import { markPicked } from "./gate/comments.ts"
import { FINAL, type GateOutcome, readGate, reopenVerify } from "./gate/gate.ts"
import { approvedCommit } from "./gate/gate-types.ts"
import { matchingStartRoute, readStart } from "./handoff/start.ts"
import { moveStateOf } from "./next/compass.ts"
import { implementStop } from "./next/implement.ts"
import { movesOf } from "./next/moves.ts"
import { refused } from "./next/refusal.ts"
import type { NextPayload } from "./next/shared.ts"
import { pendingShip, shippedPayload, waitingShips } from "./next/ship.ts"
import { finish, onTask, START_MOVE, usable } from "./next.ts"
import { applyDecision, approvalFirst } from "./next-build.ts"
import { type RepoRef, resolveRepo } from "./paths.ts"
import { finishedClosing } from "./ship/publish-gate.ts"
import { sessionKey } from "./task/binding.ts"
import { loadTask, resolveTask, type Task } from "./task/store.ts"

type Reply = Promise<Result<NextPayload>>

function unshippedStageRefusal(ctx: Ctx, task: Task): Reply | null {
  if (task.stage === "plan") return approvalFirst(ctx, task)
  if (task.stage === "implement") {
    return Promise.resolve(
      refused(`${task.slug} is still in Implement.`, [
        { what: "the build declared ready", move: "qualitylayer build done" },
      ]),
    )
  }
  if (task.stage === "verify") {
    return Promise.resolve(
      refused(`${task.slug} waits for the person's approval of the change.`, [
        { what: "their approval", move: "qualitylayer next" },
      ]),
    )
  }
  if (task.stage !== "shipped")
    return Promise.resolve(refused(`${task.slug} is ${task.stage}.`, [START_MOVE]))
  return null
}

/** `ship` on its task: the decision applied, then the landing steps or what still stands before them. */
async function landing(ctx: Ctx, found: Task, repo: RepoRef): Reply {
  let task = found
  if (await finishedClosing(ctx, task)) task = (await loadTask(ctx, repo, task.slug)) ?? task
  const applied = await applyDecision(ctx, task)
  if (!applied.ok) return applied
  task = applied.data.task
  const blocked = unshippedStageRefusal(ctx, task)
  if (blocked !== null) return blocked
  const ship = await pendingShip(ctx, repo, task.slug)
  if (ship === null) return ok({ ...(await shippedPayload(ctx, task)), already: true })
  const gate = await readGate(ctx, task)
  const approved =
    gate?.target === FINAL && gate.decision === "approved" ? approvedCommit(gate) : undefined
  return ok(approved === undefined ? ship : { ...ship, approved_commit: approved })
}

/**
 * `ship`: after the final approval, the landing steps (the approved description, the pull request
 * the person chose, with the approved commit); asked again, the pull request's triage.
 */
export async function shipVerb(ctx: Ctx): Reply {
  const repo = await resolveRepo(ctx)
  if (!repo.ok) return repo
  // A task the App approved without a pull request is shipped and no longer open, so the usual
  // lookup skips it: the one whose landing steps wait is the task `ship` means.
  if ((await resolveTask(ctx, repo.data)) === null) {
    const waiting = await waitingShips(ctx, repo.data)
    if (waiting.length > 1) {
      return refused(
        "Several shipped tasks wait for their landing steps.",
        waiting.map(({ slug }) => ({
          what: `${slug} landed`,
          move: `qualitylayer ship --task ${slug}`,
        })),
      )
    }
    const only = waiting[0]
    const task = only === undefined ? null : await loadTask(ctx, repo.data, only.slug)
    if (task !== null) {
      const found = await usable(ctx, task)
      if (!found.ok) return found
      return finish(ctx, found.data, "ship", await landing(ctx, found.data, repo.data))
    }
  }
  return onTask(ctx, "ship", (found, r) => landing(ctx, found, r))
}

/**
 * The reply to the session that hears the Plan's approval (`gate wait`, `gate decide approve`): the
 * recorded App route, or the stop that honours Settings' handover (build here, or a fresh session).
 * Null while the approval is not applied yet: the caller keeps its plain `build start` reply.
 */
export async function planApprovedReply(ctx: Ctx, task: Task): Promise<NextPayload | null> {
  const now = (await loadTask(ctx, { root: task.repoRoot, id: task.repoId }, task.slug)) ?? task
  if (now.stage !== "implement") return null
  const { state } = await moveStateOf(ctx, now)
  const chosen =
    state.stage === "implement" && !state.started
      ? matchingStartRoute(await readStart(ctx, now), await readGate(ctx, now), sessionKey(ctx.env))
      : null
  const stop = await implementStop(ctx, now, chosen ?? undefined)
  // Under "Choose where to build" the stop names no build command: neither do its moves.
  const moves =
    stop.next === undefined
      ? movesOf(state).filter((move) => !move.command.startsWith("qualitylayer build start"))
      : movesOf(state)
  return { ...stop, moves }
}

/**
 * What `wait` adds to a decision it applied: on the Plan's approval, the stop that lets the person
 * choose where the build runs; on the final approval, the ship step; on changes to the final
 * review, the reopened review and its move.
 */
export async function afterDecision(
  ctx: Ctx,
  task: Task,
  outcome: GateOutcome,
): Promise<NextPayload> {
  const now = (await loadTask(ctx, { root: task.repoRoot, id: task.repoId }, task.slug)) ?? task
  const { state } = await moveStateOf(ctx, now)
  const moves = movesOf(state)
  if (outcome.decision === "approved") {
    const stop = await planApprovedReply(ctx, now)
    if (stop !== null) return { ...outcome, ...stop }
  }
  if (outcome.decision === "approved" && now.stage === "shipped") {
    return {
      ...outcome,
      next: "qualitylayer ship",
      then_do: outcome.then_do ?? "qualitylayer ship",
      moves,
    }
  }
  if (outcome.decision === "changes" && now.stage === "verify") {
    await reopenVerify(ctx, now)
    // Handed to the agent with this reply: the person's notes read "picked up".
    await markPicked(
      ctx,
      now,
      outcome.comments.map((c) => c.id),
    )
    return {
      ...outcome,
      then_do:
        'Apply each comment test first, answer each with qualitylayer comments resolve <id> --answer "<what changed>", then qualitylayer verify recheck.',
      moves: movesOf((await moveStateOf(ctx, now)).state),
    }
  }
  return { ...outcome, moves }
}
