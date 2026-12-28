import type { ArtifactAnchor } from "../core/artifact/format.ts"
import { folderDoc } from "../core/docs/names.ts"
import { stageGateHold } from "../core/factory-runtime/stage-hold.ts"
import { addPageComment } from "../core/gate/comment-places.ts"
import {
  addArtifactComment,
  type Comment,
  type CommentInput,
  putDrafts,
  readComments,
} from "../core/gate/comments.ts"
import { readGate } from "../core/gate/gate-types.ts"
import { startAnswering } from "../core/review/answers.ts"
import { stopPageName, stopPageOfFile } from "../core/stop/names.ts"
import { type Stop, taskStops } from "../core/stop/stops.ts"
import type { Task } from "../core/task/store.ts"
import type { Ctx } from "../ctx.ts"
import { tellOutsideAgent } from "./comment-wake.ts"
import { wakeTaskSession } from "./task-wake.ts"

export async function waitingStop(ctx: Ctx, task: Task) {
  const { run, stops } = await taskStops(ctx, task)
  const own = stageGateHold(run)
  if (own) return own.gate.kind === "publish" ? null : own.stage
  const gate = await readGate(ctx, task)
  if (!gate || gate.settled || gate.decision !== "pending") return null
  const surface = gate.target === "final" ? "verify" : "plan"
  return stops.find((s) => s.surface === surface && (!run || s.id === run.executingStageId)) ?? null
}

/** Saving the Plan wakes the planner even while the gate is open. Other stops wake only on a decision. */
export async function savePageComment(
  ctx: Ctx,
  task: Task,
  file: string,
  remark: string,
  spot?: ArtifactAnchor,
) {
  const page = stopPageOfFile(file)
  const active = page ? await waitingStop(ctx, task) : null
  const stop = active && stopPageName(active.id) === page ? active : null
  const comment = await addArtifactComment(
    ctx,
    stop ? { ...task, stop: stop.id } : task,
    file,
    remark,
    spot,
  )
  if (stop?.surface === "plan") await wakePlanner(ctx, task, file, [comment], [])
  return comment
}

/**
 * A page someone sent back is in place: its agent gets their changes the way it gets a comment. The
 * planner hears of it at once, also between two approvals; at any other stop it goes with the decision.
 */
export async function savePageReturned(
  ctx: Ctx,
  task: Task,
  { stop, file }: { stop: Pick<Stop, "id" | "surface">; file: string },
  said: { remark: string; from_someone_else: string },
): Promise<Comment> {
  const held = (await waitingStop(ctx, task))?.id === stop.id
  const holder = held ? { ...task, stop: stop.id } : task
  const comment = await addPageComment(ctx, holder, file, said)
  if (stop.surface === "plan") await wakePlanner(ctx, task, file, [comment], [])
  else if (!held) await startAnswering(ctx, task).catch(() => {})
  return comment
}

/**
 * A design of a task has a new version someone sent: the planner hears of it at once, later the agent
 * that answers comments.
 */
export async function saveDesignReturned(
  ctx: Ctx,
  task: Task,
  file: string,
  said: { remark: string; from_someone_else?: string },
): Promise<void> {
  const stop = await waitingStop(ctx, task)
  const holder = stop?.surface === "plan" ? { ...task, stop: stop.id } : task
  const comment = await addPageComment(ctx, holder, file, said)
  if (task.stage === "plan") await wakePlanner(ctx, task, file, [comment], [])
  else await startAnswering(ctx, task).catch(() => {})
}

function draftStop(stop: Awaited<ReturnType<typeof waitingStop>>, doc: string) {
  if (!stop) return undefined
  if (doc === "final" || doc === `stage:${stop.id}`) return stop.id
  if (stop.surface === "plan" && doc === folderDoc("plan")) return stop.id
  if (stop.surface === "verify" && doc === folderDoc("verify")) return stop.id
  return undefined
}

export async function saveDocumentDrafts(
  ctx: Ctx,
  task: Task,
  stop: Awaited<ReturnType<typeof waitingStop>>,
  doc: string,
  drafts: CommentInput[],
) {
  const hold = draftStop(stop, doc)
  const planning = hold && stop?.surface === "plan"
  const before = planning ? await readComments(ctx, task) : []
  const saved = await putDrafts(ctx, task, doc, drafts, hold)
  if (planning)
    await wakePlanner(
      ctx,
      task,
      doc,
      saved.filter((c) => c.doc === doc && c.stop === hold),
      before,
    )
  return saved
}

/** The open Plan stop a comment on `doc` belongs to: the planner hears of it at once. */
export async function planStopOf(ctx: Ctx, task: Task, doc: string): Promise<string | undefined> {
  if (doc !== folderDoc("plan")) return undefined
  const stop = await waitingStop(ctx, task)
  return stop?.surface === "plan" ? stop.id : undefined
}

export async function wakePlanner(
  ctx: Ctx,
  task: Task,
  doc: string,
  saved: Comment[],
  before: Comment[],
) {
  const commentIds = saved
    .filter(
      (c) => !c.delivered && !before.some((old) => old.id === c.id && old.remark === c.remark),
    )
    .map((c) => c.id)
  if (!commentIds.length) return
  await wakeTaskSession(ctx, task, {
    kind: "feedback-batch",
    step: "plan",
    commentIds,
    count: commentIds.length,
  })
  await tellOutsideAgent(ctx, task, commentIds, doc)
}
