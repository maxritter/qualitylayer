import { join } from "node:path"
import { answerKind, putItemAnswer, readComments } from "../core/gate/comments.ts"
import { readGate } from "../core/gate/gate.ts"
import type { Incoming } from "../core/interaction-docs/attachments.ts"
import { flattenItems } from "../core/items.ts"
import { token } from "../core/records/contract.ts"
import { currentTaskRecordOwner } from "../core/task/answer-migration.ts"
import { taskItems } from "../core/task/items.ts"
import { applyPointAgreements, pointAgreements } from "../core/task/point-confirmations.ts"
import type { Task } from "../core/task/store.ts"
import { type Ctx, ok } from "../ctx.ts"
import type { DeliveryReceipt, TurnSnapshot } from "../interaction/contracts.ts"
import { turnBad, turnResponse } from "./interaction-turn-batch.ts"
import { refuseApprovedThere } from "./one-place.ts"

async function itemActionId(ctx: Ctx, task: Task, body: Record<string, unknown>) {
  if (body.actionId !== undefined && !token(body.actionId))
    return turnBad("Invalid saved action identity")
  if ((await currentTaskRecordOwner(ctx, task)) && body.actionId === undefined)
    return turnBad("Refresh this page before answering.")
  return ok(body.actionId as string | undefined)
}

function enableItemAnswers(item: TurnSnapshot["items"][number]): TurnSnapshot["items"][number] {
  if (item.children) return { ...item, children: item.children.map(enableItemAnswers) }
  if (item.kind === "decided") {
    return {
      ...item,
      answers: { ...item.answers, options: ["keep", "change"] as typeof item.answers.options },
    }
  }
  if (item.kind === "done") {
    return { ...item, answers: { ...item.answers, options: ["agree", "change"] } }
  }
  return item
}

export async function actionableItems(
  ctx: Ctx,
  host: { runtimeDir: string },
  items: TurnSnapshot["items"],
): Promise<TurnSnapshot["items"]> {
  return applyPointAgreements(
    items.map(enableItemAnswers),
    await pointAgreements(ctx, host, await readComments(ctx, host)),
  )
}

export async function commentReceipts(
  ctx: Ctx,
  host: { runtimeDir: string },
): Promise<DeliveryReceipt[]> {
  return (await readComments(ctx, host))
    .filter((c) => c.immediate)
    .map((c) => ({
      id: c.id,
      kind: "agreement",
      state: c.answer !== undefined ? "acted" : c.pickedAt !== undefined ? "picked-up" : "saved",
      saved: c.created,
      pickedUp: c.pickedAt ?? null,
      acted: c.answered ?? null,
      reply: c.answer ?? null,
    }))
}

async function readActionableFlatItems(ctx: Ctx, task: Task) {
  return flattenItems(
    await actionableItems(ctx, task, await taskItems(ctx, task, await readGate(ctx, task))),
  )
}

function validateItemAnswer(
  item: TurnSnapshot["items"][number],
  value: Record<string, unknown> | null,
  files: Incoming[],
):
  | { ok: true; kind: ReturnType<typeof answerKind>; note: string }
  | { ok: false; response: Response } {
  const kind = value && answerKind(value.kind)
  const disallowedKind =
    value !== null &&
    (!kind || (!item.answers.options.includes(kind) && item.answers.link !== kind))
  if (disallowedKind)
    return { ok: false, response: turnResponse(turnBad("this item has no such answer")) }
  const note = typeof value?.note === "string" ? value.note.trim() : ""
  if (note.length > 4000)
    return { ok: false, response: turnResponse(turnBad("shorten your note to 4000 characters")) }
  if (files.length && value === null)
    return { ok: false, response: turnResponse(turnBad("Attach files when sending an answer.")) }
  return { ok: true, kind: kind ?? undefined, note }
}

/** The action's id, refused where the task's agent asks for its approvals itself. */
async function allowedActionId(ctx: Ctx, task: Task, body: Record<string, unknown>) {
  const elsewhere = await refuseApprovedThere(ctx, task)
  return elsewhere.ok ? itemActionId(ctx, task, body) : elsewhere
}

export async function handleTurnItemPost(
  ctx: Ctx,
  task: Task,
  body: Record<string, unknown>,
  files: Incoming[],
): Promise<Response> {
  const actionId = await allowedActionId(ctx, task, body)
  if (!actionId.ok) return turnResponse(actionId)
  const item = (await readActionableFlatItems(ctx, task)).find((i) => i.id === body.item)
  if (!item || item.digest !== body.seen)
    return turnResponse(turnBad("This point changed. Read its current wording before answering."))
  if (item.kind === "question" || item.kind === "handback" || item.kind === "confirm")
    return turnResponse(turnBad("use this item's own guarded action"))
  const value = body.answer as Record<string, unknown> | null
  const validated = validateItemAnswer(item, value, files)
  if (!validated.ok) return validated.response
  const comment = await putItemAnswer(
    ctx,
    task,
    item,
    value === null
      ? null
      : {
          kind: validated.kind as NonNullable<typeof validated.kind>,
          at: ctx.clock.now(),
          ...(validated.note ? { note: validated.note } : {}),
        },
    { files, actionId: actionId.data },
  )
  const next = (await readActionableFlatItems(ctx, task)).find((i) => i.id === item.id)
  return turnResponse(
    ok({
      item: next ?? item,
      receipt: comment ? (await commentReceipts(ctx, task)).find((r) => r.id === comment.id) : null,
    }),
  )
}

function isBatchAgreeEntry(value: unknown): value is { item: string; seen: string } {
  return (
    Boolean(value) &&
    typeof value === "object" &&
    typeof (value as { item?: unknown }).item === "string" &&
    typeof (value as { seen?: unknown }).seen === "string"
  )
}

function parseAgreeItemsRequest(
  body: Record<string, unknown>,
): { item: string; seen: string }[] | null {
  if (!Array.isArray(body.items) || body.items.length === 0 || body.items.length > 500) return null
  if (!body.items.every(isBatchAgreeEntry)) return null
  const answer = body.answer
  if (!answer || typeof answer !== "object" || (answer as Record<string, unknown>).kind !== "agree")
    return null
  return body.items
}

function isStaleDoneItem(item: TurnSnapshot["items"][number] | undefined, seen: string): boolean {
  if (!item || item.digest !== seen) return true
  return item.kind !== "done" || Boolean(item.children) || !item.answers.options.includes("agree")
}

export async function handleTurnItemsAgreePost(
  ctx: Ctx,
  task: Task,
  body: Record<string, unknown>,
): Promise<Response> {
  const actionId = await allowedActionId(ctx, task, body)
  if (!actionId.ok) return turnResponse(actionId)
  const requested = parseAgreeItemsRequest(body)
  if (!requested)
    return turnResponse(turnBad("expected {items:[{item,seen}],answer:{kind:'agree'}}"))
  if (new Set(requested.map((value) => value.item)).size !== requested.length)
    return turnResponse(turnBad("a point must appear only once"))
  return ctx.fs.withLock(join(task.runtimeDir, "comments.lock"), async () => {
    const items = await readActionableFlatItems(ctx, task)
    const stale = requested
      .filter((value) =>
        isStaleDoneItem(
          items.find((i) => i.id === value.item),
          value.seen,
        ),
      )
      .map((value) => value.item)
    if (stale.length) {
      return Response.json(
        {
          ok: false,
          error: {
            code: "bad_args",
            message: `These points changed: ${stale.join(", ")}. Read their current wording before agreeing.`,
            stale,
          },
        },
        { status: 400 },
      )
    }
    for (const value of requested) {
      const item = items.find((i) => i.id === value.item)
      const canAgree =
        item &&
        item.state === "open" &&
        item.answer?.kind !== "change" &&
        item.answer?.kind !== "fix"
      if (canAgree) {
        await putItemAnswer(
          ctx,
          task,
          item,
          { kind: "agree", at: ctx.clock.now() },
          { held: true, actionId: actionId.data },
        )
      }
    }
    return turnResponse(
      ok({
        items: await actionableItems(
          ctx,
          task,
          await taskItems(ctx, task, await readGate(ctx, task)),
        ),
      }),
    )
  })
}
