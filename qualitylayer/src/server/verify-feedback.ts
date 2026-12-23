// Batched Verify visual annotation & feedback endpoint (`POST /api/tasks/:id/verify-feedback`).
// Saves all staged built-screen pins and notes as one batch, reopens Verify cleanly, and wakes
// the task's single build session on its task branch (never spawning parallel sessions on main).

import { requestStage } from "../core/factory-runtime/person-request.ts"
import { changesGoTo } from "../core/factory-runtime/stage-hold.ts"
import { pinnedRunOf } from "../core/factory-runtime/stage-text.ts"
import { addBuildComment } from "../core/gate/comments.ts"
import { record } from "../core/gate/gate.ts"
import { reopenVerify } from "../core/gate/gate-phase.ts"
import { openGate } from "../core/gate/gate-types.ts"
import type { Task } from "../core/task/store.ts"
import { type Ctx, err, ok, type Result } from "../ctx.ts"
import { locate } from "./api-locate.ts"
import { wakeTaskSession } from "./task-wake.ts"

export type VerifyAnnotationInput = {
  screen: string
  x: number
  y: number
  note: string
  round?: number
}

function validCoord(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null
  const rounded = Math.round(value)
  return rounded >= 0 && rounded <= 100 ? rounded : null
}

function parseOneAnnotation(item: unknown): VerifyAnnotationInput | null {
  if (typeof item !== "object" || item === null) return null
  const rec = item as Record<string, unknown>
  const screen = typeof rec.screen === "string" ? rec.screen.trim() : ""
  const note = typeof rec.note === "string" ? rec.note.trim() : ""
  const x = validCoord(rec.x)
  const y = validCoord(rec.y)
  if (screen === "" || note === "" || x === null || y === null) return null
  const round = typeof rec.round === "number" && rec.round > 0 ? Math.floor(rec.round) : undefined
  return { screen, x, y, note: note.slice(0, 2000), ...(round !== undefined ? { round } : {}) }
}

function parseAnnotations(raw: unknown): VerifyAnnotationInput[] {
  if (!Array.isArray(raw)) return []
  const out: VerifyAnnotationInput[] = []
  for (const item of raw) {
    const parsed = parseOneAnnotation(item)
    if (parsed !== null) out.push(parsed)
    if (out.length >= 25) break
  }
  return out
}

/**
 * Changes sent from the open review are the person's request for changes where the factory takes it up
 * in an earlier stage; that stage's name, or undefined where Verify fixes them itself.
 */
async function sentBackTo(ctx: Ctx, task: Task): Promise<string | undefined> {
  const gate = changesGoTo(await pinnedRunOf(ctx, task)) === null ? null : await openGate(ctx, task)
  if (gate === null) return undefined
  const sent = await record(ctx, task, "changes", { by: "cockpit", gateId: gate.id })
  return sent.ok ? requestStage(ctx, task) : undefined
}

export async function postVerifyFeedback(
  ctx: Ctx,
  id: string,
  body: Record<string, unknown>,
): Promise<Result<unknown>> {
  const found = await locate(ctx, id)
  if (!found.ok) return found
  const { task } = found.data
  const annotations = parseAnnotations(body.annotations)
  const generalNote = typeof body.note === "string" ? body.note.trim().slice(0, 4000) : ""
  if (annotations.length === 0 && generalNote === "") {
    return err({ code: "bad_args", message: "Add at least one visual pin or note before sending." })
  }

  const commentIds: string[] = []
  for (const [index, pin] of annotations.entries()) {
    const roundTag = pin.round !== undefined ? ` · Round ${pin.round}` : ""
    const remark = `[Verify pin ${index + 1} · ${pin.screen}${roundTag} (${pin.x}%, ${pin.y}%)] ${pin.note}`
    const added = await addBuildComment(
      ctx,
      task,
      {
        kind: "picture",
        id: `${pin.screen}#pin-${index + 1}`,
        quote: `${pin.screen} (${pin.x}%, ${pin.y}%)`,
      },
      remark,
    )
    commentIds.push(added.id)
  }
  if (generalNote !== "") {
    const added = await addBuildComment(
      ctx,
      task,
      { kind: "picture", id: "verify-feedback", quote: "Verify review" },
      `[Verify feedback] ${generalNote}`,
    )
    commentIds.push(added.id)
  }

  const stage = task.stage === "verify" ? await sentBackTo(ctx, task) : undefined
  if (stage !== undefined) {
    const wake = await wakeTaskSession(ctx, task, { kind: "gate-changes", target: "final", stage })
    return ok({ count: commentIds.length, commentIds, wake })
  }
  if (task.stage === "verify") {
    await reopenVerify(ctx, task).catch(() => {})
  }
  const total = annotations.length + (generalNote !== "" ? 1 : 0)
  const screens = [...new Set(annotations.map((a) => a.screen))]
  const summary = screens.length > 0 ? screens.join(", ") : undefined
  const wake = await wakeTaskSession(ctx, task, {
    kind: "feedback-batch",
    commentIds,
    step: "verify",
    count: total,
    ...(summary ? { summary } : {}),
  })

  return ok({ count: total, commentIds, wake })
}
