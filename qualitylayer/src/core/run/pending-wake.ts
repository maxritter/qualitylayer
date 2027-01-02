// Durable per-task event-driven wake inbox (`pending-wake.json`).
// App decisions (gate approvals/changes, question answers, Verify visual annotations, resolved needs)
// write here atomically so managed runs wake immediately and external IDE/CLI sessions pick them up
// automatically on their next hook without blocking polling loops.

import { randomUUID } from "node:crypto"
import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import type { Task } from "../task/store.ts"
import { formatWakePrompt } from "./pending-wake-format.ts"

export { formatWakePrompt }

export type WakeTrigger =
  | { kind: "gate-approved"; target: "plan" | "final"; remark?: string }
  /** `stage`: the factory's stage the request sent the task back to, when that is not Verify. */
  | { kind: "gate-changes"; target: "plan" | "final"; remark?: string; stage?: string }
  /** `more`: the person pressed Tell me more on the question, which stays open. */
  | { kind: "answers-ready"; batchId?: string; questionIds: string[]; more?: boolean }
  | {
      kind: "feedback-batch"
      commentIds: string[]
      /** `implement`: comments on lines of the code, stored on the task until an agent takes them. */
      step: "plan" | "implement" | "verify"
      count: number
      summary?: string
    }
  | { kind: "need-resolved"; needFor: string; note?: string }
  /** What is new on its pull request, handed over by the person. */
  | { kind: "pull-request"; message: string }
  | { kind: "jira-sync"; ticketKey: string; ticketUrl: string; summary: string }
  | {
      kind: "review-done"
      point: "plan" | "verify"
      reviewer: string
      file: string
      findings: number
      /** Set when the review gave no answer: how it ended, as a sentence without its full stop. */
      ended?: string
    }
  | {
      kind: "factory-gate"
      runId: string
      stageId: string
      gateId: string
      decision: "approved" | "changes-requested" | "done" | "declined"
      remark?: string
    }
  | {
      kind: "factory-stage-ready"
      runId: string
      stageId: string
      stageLabel: string
    }

export type PendingWakeRecord = {
  id: string
  createdAt: number
  trigger: WakeTrigger
  prompt: string
  consumedAt?: number
  consumedBy?: string
}

type WakeStore = { version: 1; items: PendingWakeRecord[] }

const MAX_RETAINED_WAKES = 40

const wakePath = (task: Pick<Task, "runtimeDir">) => join(task.runtimeDir, "pending-wake.json")
const wakeLockPath = (task: Pick<Task, "runtimeDir">) => join(task.runtimeDir, "pending-wake.lock")

async function readStore(ctx: Ctx, task: Pick<Task, "runtimeDir">): Promise<WakeStore> {
  try {
    const raw = JSON.parse(await ctx.fs.readFile(wakePath(task))) as Partial<WakeStore>
    return Array.isArray(raw.items) ? { version: 1, items: raw.items } : { version: 1, items: [] }
  } catch {
    return { version: 1, items: [] }
  }
}

async function writeStore(
  ctx: Ctx,
  task: Pick<Task, "runtimeDir">,
  store: WakeStore,
): Promise<void> {
  await ctx.fs.mkdir(task.runtimeDir)
  const trimmed = store.items.slice(-MAX_RETAINED_WAKES)
  await ctx.fs.atomicWrite(
    wakePath(task),
    `${JSON.stringify({ version: 1, items: trimmed }, null, 2)}\n`,
  )
}

/** Wakes pasted together stay under a single host input frame, paste markers included. */
export const WAKE_BATCH_BYTES = 12 * 1024

/** Group wakes into messages that each fit one input frame, keeping their order. */
export function wakeBatches(wakes: readonly PendingWakeRecord[]): PendingWakeRecord[][] {
  const batches: PendingWakeRecord[][] = []
  let size = 0
  for (const wake of wakes) {
    const bytes = Buffer.byteLength(wake.prompt) + 1
    const last = batches.at(-1)
    if (last && size + bytes <= WAKE_BATCH_BYTES) {
      last.push(wake)
      size += bytes
    } else {
      batches.push([wake])
      size = bytes
    }
  }
  return batches
}

function matchingPendingWake(
  items: readonly PendingWakeRecord[],
  trigger: WakeTrigger,
  prompt: string,
): PendingWakeRecord | undefined {
  return items.find((item) => {
    if (item.consumedAt !== undefined) return false
    if (item.prompt === prompt) return true
    return (
      trigger.kind === "answers-ready" &&
      item.trigger.kind === "answers-ready" &&
      item.trigger.batchId === trigger.batchId
    )
  })
}

export async function enqueuePendingWake(
  ctx: Ctx,
  task: Pick<Task, "runtimeDir" | "slug" | "branch">,
  trigger: WakeTrigger,
): Promise<PendingWakeRecord> {
  return ctx.fs.withLock(wakeLockPath(task), async () => {
    const store = await readStore(ctx, task)
    const prompt = formatWakePrompt(task, trigger)
    const now = ctx.clock.now()
    const existing = matchingPendingWake(store.items, trigger, prompt)
    if (existing !== undefined) {
      existing.createdAt = now
      existing.prompt = prompt
      if (trigger.kind === "answers-ready" && existing.trigger.kind === "answers-ready") {
        existing.trigger = {
          ...trigger,
          questionIds: [...new Set([...existing.trigger.questionIds, ...trigger.questionIds])],
        }
      }
      await writeStore(ctx, task, store)
      return existing
    }
    const record: PendingWakeRecord = {
      id: randomUUID(),
      createdAt: now,
      trigger,
      prompt,
    }
    store.items.push(record)
    await writeStore(ctx, task, store)
    return record
  })
}

export async function readPendingWakes(
  ctx: Ctx,
  task: Pick<Task, "runtimeDir">,
): Promise<PendingWakeRecord[]> {
  const store = await readStore(ctx, task)
  return store.items.filter((item) => item.consumedAt === undefined)
}

/** Whether a review that started at `since` was already announced to the agent, delivered or not. */
export async function toldOfReview(
  ctx: Ctx,
  task: Pick<Task, "runtimeDir">,
  point: string,
  since: number,
): Promise<boolean> {
  return (await readStore(ctx, task)).items.some(
    ({ trigger, createdAt }) =>
      trigger.kind === "review-done" && trigger.point === point && createdAt >= since,
  )
}

export async function deliverPendingHookWakes(
  ctx: Ctx,
  task: Pick<Task, "runtimeDir">,
  consumer: string,
): Promise<string | null> {
  const wakes = await readPendingWakes(ctx, task)
  if (wakes.length === 0) return null
  const consumed = await consumePendingWakes(
    ctx,
    task,
    consumer,
    wakes.map((w) => w.id),
  )
  const unique = [...new Set(consumed.map((item) => item.prompt))]
  return unique.length > 0 ? unique.join("\n") : null
}

/** Drops the wakes that have nothing left to say, because the agent has what they announce. */
export async function dropWakes(
  ctx: Ctx,
  task: Pick<Task, "runtimeDir">,
  consumer: string,
  spent: (trigger: WakeTrigger) => boolean,
): Promise<void> {
  const done = (await readPendingWakes(ctx, task)).filter((wake) => spent(wake.trigger))
  if (done.length === 0) return
  await consumePendingWakes(
    ctx,
    task,
    consumer,
    done.map((wake) => wake.id),
  ).catch(() => [])
}

/** The agent has these questions' answers or requests, asked alone or in a batch. */
export const dropAnswerWakes = (
  ctx: Ctx,
  task: Pick<Task, "runtimeDir">,
  ids: readonly (string | undefined)[],
): Promise<void> =>
  dropWakes(
    ctx,
    task,
    "answer-read",
    (trigger) =>
      trigger.kind === "answers-ready" && trigger.questionIds.every((id) => ids.includes(id)),
  )

/**
 * The agent took or answered these comments: a wake that only announces them says nothing new.
 * `round`: some came with the person's decision for changes, so that request is taken up too.
 */
export const dropCommentWakes = (
  ctx: Ctx,
  task: Pick<Task, "runtimeDir">,
  ids: readonly string[],
  round = false,
): Promise<void> =>
  dropWakes(
    ctx,
    task,
    "comments-read",
    (trigger) =>
      (round && trigger.kind === "gate-changes") ||
      (trigger.kind === "feedback-batch" &&
        trigger.step === "implement" &&
        trigger.commentIds.every((id) => ids.includes(id))),
  )

export async function consumePendingWakes(
  ctx: Ctx,
  task: Pick<Task, "runtimeDir">,
  consumer: string,
  ids?: readonly string[],
): Promise<PendingWakeRecord[]> {
  return ctx.fs.withLock(wakeLockPath(task), async () => {
    const store = await readStore(ctx, task)
    const now = ctx.clock.now()
    const idSet = ids ? new Set(ids) : null
    const consumed: PendingWakeRecord[] = []
    for (const item of store.items) {
      if (item.consumedAt !== undefined) continue
      if (idSet !== null && !idSet.has(item.id)) continue
      item.consumedAt = now
      item.consumedBy = consumer
      consumed.push(item)
    }
    if (consumed.length > 0) await writeStore(ctx, task, store)
    return consumed
  })
}
