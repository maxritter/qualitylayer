// What is left once the person approved the change: usually nothing.

import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { pinnedRunOf } from "../factory-runtime/stage-text.ts"
import { readGate } from "../gate/gate.ts"
import { secretsCommitted } from "../git/task-change.ts"
import type { RepoRef } from "../paths.ts"
import { notApprovedWords } from "../ship/approved-change.ts"
import { requestStep } from "../ship/choice.ts"
import { requestWords, unsureWords } from "../ship/publish-choices.ts"
import { openedByHand } from "../ship/publish-facts.ts"
import { secretWords } from "../stop/facts-words.ts"
import { loadTask, type Task } from "../task/store.ts"
import { shipCommand, waitingShips } from "./ship.ts"

/** Whether the task builds its Plan itself: a factory may have that done by other tasks. */
export async function factoryBuilds(ctx: Ctx, task: Task): Promise<boolean> {
  const stages = (await pinnedRunOf(ctx, task))?.pinnedSpec.blueprint.stages
  return (
    !stages || Object.values(stages).some(({ stepProjection }) => stepProjection === "implement")
  )
}

/** Whether the task's factory goes on after the final approval: with a stage of its own, or to publish. */
export async function factoryGoesOn(ctx: Ctx, task: Task): Promise<boolean> {
  const run = await pinnedRunOf(ctx, task)
  const stages = run?.pinnedSpec.blueprint.stages ?? {}
  const now = stages[run?.executingStageId ?? ""]
  if (now === undefined) return false
  return (
    now.to.some(({ fact, stage }) => fact === "gate.approved" && stages[stage] !== undefined) ||
    Object.values(now.gates).some(({ kind }) => kind === "publish")
  )
}

/**
 * What an approved change still asks of the agent: a factory's next stage, the pull request the App
 * opens, or nothing at all.
 */
export async function afterApproval(
  ctx: Ctx,
  task: Task,
): Promise<{ message: string; then_do?: string }> {
  const now = await loadTask(ctx, { root: task.repoRoot, id: task.repoId }, task.slug)
  const shipped = now?.stage === "shipped"
  const step = shipped ? await requestStep(ctx, task) : null
  if (step === "follow")
    return {
      message: "The change is approved. What follows is its pull request.",
      then_do: shipCommand(task.slug),
    }
  const change = (await readGate(ctx, task))?.approvedChange
  const unsure = change?.unsure
  const secrets = secretWords(await secretsCommitted(ctx, now ?? task))
  const out = [secrets && `${secrets}.`, await notApprovedWords(ctx, now ?? task, change?.open)]
    .filter(Boolean)
    .join(" ")
  const first = unsure
    ? ` First tell them, before anything is committed: ${unsureWords(unsure)}`
    : ""
  const picked = step === "create"
  const request = requestWords(task.slug, await openedByHand(ctx, task), picked)
  const left = shipped && !picked ? "; nothing is left to run" : ""
  const when = picked
    ? "They picked its pull request in your dialog:"
    : "Only when their words ask for the pull request too,"
  return {
    message: `The change is approved${left}.${out === "" ? "" : ` Tell them: ${out}`}${first} ${when} ${request}`,
    ...(shipped ? {} : { then_do: "qualitylayer next" }),
  }
}

/** Approved tasks whose pull request the agent has not followed yet, newest first. */
export async function requestedShips(ctx: Ctx, repo: RepoRef): Promise<string[]> {
  const asked: string[] = []
  for (const { slug, tasksDir } of await waitingShips(ctx, repo))
    if (await requestStep(ctx, { runtimeDir: join(tasksDir, slug) })) asked.push(slug)
  return asked
}
