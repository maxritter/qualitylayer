// The verbs: every change of a task is a command that says what the agent claims (plan §3.7). `next`
// only reads (next/compass.ts); these act, each idempotent (`already: true` when repeated after it
// succeeded), each refusal with `missing` (what is not there, and the move that settles it), each
// reply with the moves open after it, from the one table in next/moves.ts.

import { type Ctx, ok, type Result } from "../ctx.ts"
import { ciParityWarning } from "./ci-parity.ts"
import { skippedPageText } from "./factory/page-files.ts"
import { backgroundEnd } from "./factory-runtime/background.ts"
import { factoryStageCompass } from "./factory-runtime/stage-compass.ts"
import { pinnedRunOf } from "./factory-runtime/stage-text.ts"
import { moveStateOf } from "./next/compass.ts"
import { movesOf } from "./next/moves.ts"
import { actionable, refused } from "./next/refusal.ts"
import { served } from "./next/reply.ts"
import { base, type NextPayload } from "./next/shared.ts"
import { showMePayload } from "./next/ship.ts"
import { handback } from "./next/start.ts"
import { type BriefStep, brief, commitBriefMarker } from "./next-brief.ts"
import { buildDoneVerb, buildStartVerb, verifyVerbCmd } from "./next-build.ts"
import { hasBriefBeenSeen } from "./next-once.ts"
import { shipVerb } from "./next-ship.ts"
import { type StartOptions, startFromPlan, startReview, startWorkflowTask } from "./next-start.ts"
import { type RepoRef, resolveRepo } from "./paths.ts"
import { isArchived } from "./task/archive.ts"
import { advance } from "./task/machine.ts"
import {
  EARLIER_LAYOUT_REASON,
  isCurrentLayout,
  loadTask,
  lostIdentity,
  registerProject,
  resolveTask,
  type Task,
} from "./task/store.ts"

export { type Compass, compass } from "./next/compass.ts"

export type { NextPayload } from "./next/shared.ts"
export type { StartOptions } from "./next-start.ts"
export { type BriefStep, brief, buildDoneVerb, buildStartVerb, shipVerb, verifyVerbCmd }

type Replied = Result<NextPayload>
type Reply = Promise<Replied>

export const START_MOVE = { what: "a task", move: 'qualitylayer task start "<request>"' }

/** The open task a verb acts on, or the refusal that names how to get one. */
export async function taskOf(ctx: Ctx, repo: RepoRef): Promise<Result<Task>> {
  const task = await resolveTask(ctx, repo)
  if (task === null) {
    const lost = await lostIdentity(ctx, repo)
    return lost !== null
      ? refused(lost.message, [{ what: `task ${lost.slug}`, move: lost.move }])
      : refused("No open task in this repository.", [START_MOVE])
  }
  return usable(ctx, task)
}

/** A task the workflow can act on: of this workflow, not archived, not a Chat. */
export async function usable(ctx: Ctx, task: Task): Promise<Result<Task>> {
  if (!isCurrentLayout(task)) return refused(`${task.slug}: ${EARLIER_LAYOUT_REASON}`, [START_MOVE])
  if (await isArchived(ctx, task))
    return refused(`${task.slug} is archived.`, [
      { what: "the task restored", move: `qualitylayer task restore ${task.slug}` },
    ])
  if (task.type === "chat")
    return refused("This is a Chat, outside the workflow's steps.", [
      { what: "a task made from it", move: "qualitylayer chat promote --type feature|bugfix" },
    ])
  if (task.type === "review")
    return refused("This is a review: one step, no Plan, no build, nothing to approve.", [
      { what: "where the review stands", move: "qualitylayer next" },
    ])
  return ok(task)
}

/**
 * A verb's reply as it leaves: a refusal made actionable; a success
 * with the moves open after it, the CI warning, and the texts filled and marked (`served`).
 */
async function movesForReply(
  ctx: Ctx,
  task: Task,
  state: Parameters<typeof movesOf>[0],
  payload: NextPayload,
) {
  const raw = movesOf(state)
  const step =
    state.stage === "plan" || state.stage === "implement" || state.stage === "verify"
      ? state.stage
      : null
  if (step === null) return raw
  const justServed =
    payload.phase === step &&
    typeof payload.instructions === "string" &&
    payload.instructions.trim() !== ""
  if (!justServed && !(await hasBriefBeenSeen(ctx, task, step))) return raw
  const briefCommand = `qualitylayer brief ${step}`
  return raw.filter((move) => move.command !== briefCommand)
}

export async function finish(ctx: Ctx, task: Task, _verb: string, result: Replied): Reply {
  if (!result.ok) return { ok: false, error: actionable(result.error) }
  const now = (await loadTask(ctx, { root: task.repoRoot, id: task.repoId }, task.slug)) ?? task
  const { state } = await moveStateOf(ctx, now)
  const warning = isCurrentLayout(now) ? await ciParityWarning(ctx, now) : null
  const moves =
    now.type === "review"
      ? undefined
      : ((await factoryStageCompass(ctx, now))?.moves ??
        (await movesForReply(ctx, now, state, result.data)))
  const data: NextPayload = {
    ...result.data,
    ...(warning !== null
      ? {
          warnings: [...((result.data.warnings as string[] | undefined) ?? []), warning],
          instructions: `${warning}\n\n${String(result.data.instructions ?? "")}`.trim(),
        }
      : {}),
    // A review keeps its own moves: the stage it shares with a Chat has none of the Chat's.
    ...(moves !== undefined ? { moves } : {}),
  }
  const wasOnce = data.instructions_once === true
  const out = await served(ctx, data)
  if (out.ok && !wasOnce) await commitBriefMarker(ctx, now, out.data)
  return out
}

/** The verb run on the open task; its refusals and replies finished alike. */
export async function onTask(
  ctx: Ctx,
  verb: string,
  act: (task: Task, repo: RepoRef) => Reply,
): Reply {
  const repo = await resolveRepo(ctx)
  if (!repo.ok) return repo
  const task = await taskOf(ctx, repo.data)
  if (!task.ok) return task
  return finish(ctx, task.data, verb, await act(task.data, repo.data))
}

/** A start's reply with the shared pages an error kept from applying, for the agent to pass on. */
async function withSkippedPages(ctx: Ctx, repo: RepoRef, started: Replied): Reply {
  if (!started.ok) return started
  const task = await loadTask(ctx, repo, String(started.data.task))
  const skipped = (task && (await pinnedRunOf(ctx, task))?.skippedPages) ?? []
  if (skipped.length === 0) return started
  const warnings = skipped.map(skippedPageText)
  const { instructions } = started.data
  return ok({
    ...started.data,
    warnings: [...((started.data.warnings as string[] | undefined) ?? []), ...warnings],
    ...(typeof instructions === "string"
      ? { instructions: `Tell the person: ${warnings.join(" ")}\n\n${instructions}` }
      : {}),
  })
}

/** `task start "<request>"`: a task at Plan, its brief, and the place question when nothing is chosen. */
export async function taskStart(ctx: Ctx, request: string, options: StartOptions = {}): Reply {
  const repo = await resolveRepo(ctx)
  if (!repo.ok) return repo
  await registerProject(ctx, repo.data)
  if (options.fromPlan === undefined && options.type === "review")
    return startReview(ctx, repo.data, request, options)
  const started =
    options.fromPlan !== undefined
      ? await startFromPlan(ctx, repo.data, options.fromPlan, options)
      : await startWorkflowTask(ctx, repo.data, request, options)
  return withSkippedPages(ctx, repo.data, started)
}

async function handbackTaskReply(
  ctx: Ctx,
  repo: RepoRef,
  task: Task,
  reason: string,
  options: { prompt?: string; title?: string },
): Reply {
  if (task.stage === "abandoned") return ok(base(task, { already: true, done: true }))
  if (task.stage !== "plan") {
    return refused(
      `Task handback is available during Plan. ${task.slug} is in ${task.stage}.`,
      task.stage === "verify"
        ? [
            { what: "the current Verify move", move: "qualitylayer next" },
            {
              what: "a prerequisite only the person can provide",
              move: 'qualitylayer need "<what. why>" --for T<n>',
            },
          ]
        : [{ what: "the task stopped instead", move: "qualitylayer task abandon" }],
    )
  }
  return handback(ctx, repo, task, reason, options)
}

/** `task handback "<reason>" --prompt "<prompt>"`: close the Plan task and keep a plain prompt. */
export async function taskHandback(
  ctx: Ctx,
  reason: string,
  options: { prompt?: string; title?: string } = {},
): Reply {
  const repo = await resolveRepo(ctx)
  if (!repo.ok) return repo
  const found = await resolveTask(ctx, repo.data)
  // Without a task, the prompt is kept on its own in the App's history.
  if (found === null) return handback(ctx, repo.data, null, reason, options)
  const task = await usable(ctx, found)
  if (!task.ok) return task
  return finish(
    ctx,
    task.data,
    "task handback",
    await handbackTaskReply(ctx, repo.data, task.data, reason, options),
  )
}

async function abandonTaskReply(ctx: Ctx, task: Task): Reply {
  const abandoned = await advance(ctx, task, "user_abandoned")
  if (!abandoned.ok) return abandoned
  if (task.factory?.background) return ok(base(task, await backgroundEnd(task)))
  return ok(
    base(task, {
      done: true,
      message: `${task.slug} was abandoned; its files stay in the repository.`,
    }),
  )
}

/** `task abandon`: stop the task; its files stay. */
export async function taskAbandon(ctx: Ctx): Reply {
  const repo = await resolveRepo(ctx)
  if (!repo.ok) return repo
  const found = await resolveTask(ctx, repo.data)
  if (found === null) return refused("No open task in this repository.", [START_MOVE])
  if (found.stage === "abandoned")
    return ok(base(found, { already: true, done: true, moves: movesOf({ stage: "abandoned" }) }))
  const task = await usable(ctx, found)
  if (!task.ok) return task
  return finish(ctx, task.data, "task abandon", await abandonTaskReply(ctx, task.data))
}

/** `show <topic>`: the "show me" view of a topic, at any stage, without moving the task. */
export async function showTopic(ctx: Ctx, topic: string): Reply {
  const repo = await resolveRepo(ctx)
  if (!repo.ok) return repo
  return served(ctx, await showMePayload(ctx, await resolveTask(ctx, repo.data), topic))
}
