// The steps of `done` once everything was run: what is open is named, the reviewers read, and what only
// the person can give is waited for.

import { type Ctx, ok, type Result } from "../../ctx.ts"
import { notedPage } from "../stop/reply.ts"
import { finalStop } from "../stop/stops.ts"
import type { Task } from "../task/store.ts"
import { leftNow } from "./left-open.ts"
import { missingItems, openComments, openPoints } from "./missing.ts"
import { pageOfNothing, pageToDraw } from "./page-to-draw.ts"
import type { Proven } from "./proof.ts"
import { missingReply, reviewReply, waitingReply } from "./replies.ts"
import { readersNow, review } from "./reviewers.ts"
import { readReviews } from "./reviews.ts"
import type { DoneOptions, DoneReply, MissingItem } from "./types.ts"

/** Where a call stands: each step goes on from what the one before left here. */
export type At = {
  task: Task
  options: DoneOptions
  proven?: Proven
  /** What the answer begins with, whichever step gives it. */
  first: string[]
}

/** One step of `done`: its reply ends the call; null goes on to the next. */
export type Step = (ctx: Ctx, at: At) => Promise<Result<DoneReply> | null>

/** The result's page where it is broken or older than the code, or missing where it is all there is to read. */
async function pageItem(ctx: Ctx, task: Task): Promise<MissingItem[]> {
  if ((await leftNow(ctx, task)).has("page")) return []
  const page = await notedPage(ctx, task, await finalStop(ctx, task), { agentOnly: true })
  const what = page?.words || (await pageOfNothing(ctx, task))
  return what === "" ? [] : [{ id: "page", what, leave: true }]
}

/**
 * A reader that needs nothing of the checks starts at once, and they run while it reads. Not while a comment
 * of the person is open or something is being left: then this call goes on to what it was made for.
 */
export const readsEarly: Step = async (ctx, { task, options }) => {
  if (options.leave !== undefined || (await openComments(ctx, task)).length > 0) return null
  const read = await review(ctx, task, true)
  if (read.start.length === 0) return null
  const toDraw = await pageToDraw(ctx, task)
  const reply = reviewReply(task, read, [], { toDraw, early: true })
  return reply && ok(reply)
}

/** What a command finds is named with everything else that is known, also while somebody still reads. */
export const commandsFound: Step = async (ctx, { task, proven }) => {
  const found = proven ? await missingItems(ctx, task, proven) : []
  if (found.length === 0) return null
  const { atWork, open, due } = await readersNow(ctx, task)
  const all = [...found, ...open]
  // Who has not answered yet may still show a point: until then none is asked for.
  const named = atWork.length + due > 0 ? all : await openPoints(ctx, task, all)
  return ok(missingReply(task, [...named, ...(await pageItem(ctx, task))], atWork))
}

export const reviewed: Step = async (ctx, { task }) => {
  const read = await review(ctx, task)
  const page = await pageItem(ctx, task)
  // How the page is drawn is said once, with the first reader, and again when the review opens without one.
  const first = (await readReviews(ctx, task)).length <= read.start.length
  const toDraw = first ? await pageToDraw(ctx, task) : ""
  const reading = reviewReply(task, read, page, { toDraw })
  if (reading !== null) return ok(reading)
  const open = [...(await openPoints(ctx, task, read.open)), ...page]
  return open.length > 0 ? ok(missingReply(task, open)) : null
}

export const waits: Step = async (ctx, { task }) => {
  const waiting = await waitingReply(ctx, task)
  return waiting === null ? null : ok(waiting)
}
