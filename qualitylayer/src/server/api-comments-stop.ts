import type { ArtifactAnchor } from "../core/artifact/format.ts"
import { folderDoc } from "../core/docs/names.ts"
import { stageGateHold } from "../core/factory-runtime/stage-hold.ts"
import {
  addArtifactComment,
  type Comment,
  type CommentInput,
  putDrafts,
  readComments,
} from "../core/gate/comments.ts"
import { readGate } from "../core/gate/gate-types.ts"
import { stopPageName, stopPageOfFile } from "../core/stop/names.ts"
import { taskStops } from "../core/stop/stops.ts"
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

async function wakePlanner(ctx: Ctx, task: Task, doc: string, saved: Comment[], before: Comment[]) {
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
