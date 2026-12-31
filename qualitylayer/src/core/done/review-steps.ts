// The steps of `done` once everything was run: what is open is named, the reviewers read, and what only
// the person can give is waited for.

import { type Ctx, ok, type Result } from "../../ctx.ts"
import { notedPage } from "../stop/reply.ts"
import { finalStop } from "../stop/stops.ts"
import type { Task } from "../task/store.ts"
import { leftNow } from "./left-open.ts"
import { missingItems, openPoints } from "./missing.ts"
import { pageToDraw } from "./page-to-draw.ts"
import type { Proven } from "./proof.ts"
import { missingReply, reviewReply, waitingReply } from "./replies.ts"
import { review, reviewersDue } from "./reviewers.ts"
import type { DoneOptions, DoneReply, MissingItem } from "./types.ts"

/** Where a call stands: each step goes on from what the one before left here. */
export type At = { task: Task; options: DoneOptions; proven?: Proven }

/** One step of `done`: its reply ends the call; null goes on to the next. */
export type Step = (ctx: Ctx, at: At) => Promise<Result<DoneReply> | null>

/** The result's page where it is broken or older than the code; nothing without one. */
async function pageItem(ctx: Ctx, task: Task): Promise<MissingItem[]> {
  const page = await notedPage(ctx, task, await finalStop(ctx, task), { agentOnly: true })
  return page === null || page.words === "" || (await leftNow(ctx, task)).has("page")
    ? []
    : [{ id: "page", what: page.words, leave: true }]
}

/** What is open, with the page, which alone is a reason to wait too. */
async function missing(
  ctx: Ctx,
  task: Task,
  found: readonly MissingItem[],
): Promise<Result<DoneReply>> {
  return ok(missingReply(task, [...found, ...(await pageItem(ctx, task))]))
}

/** What a command finds is fixed first: nobody reads a change that is about to move. */
export const commandsFound: Step = async (ctx, { task, proven }) => {
  const found = proven ? await missingItems(ctx, task, proven) : []
  if (found.length === 0) return null
  // Without a reviewer the points are the agent's to show: they are named at once.
  const read = (await reviewersDue(ctx, task)).seats.length > 0
  return missing(ctx, task, read ? found : await openPoints(ctx, task, found))
}

export const reviewed: Step = async (ctx, { task }) => {
  const read = await review(ctx, task)
  if (!read.ok) return read
  const reading = reviewReply(
    task,
    read.data,
    await pageItem(ctx, task),
    await pageToDraw(ctx, task),
  )
  if (reading !== null) return ok(reading)
  const open = await openPoints(ctx, task, read.data.open)
  return open.length > 0 || (await pageItem(ctx, task)).length > 0 ? missing(ctx, task, open) : null
}

export const waits: Step = async (ctx, { task }) => {
  const waiting = await waitingReply(ctx, task)
  return waiting === null ? null : ok(waiting)
}
