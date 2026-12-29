// What the App knows about each stop of a task: where it stands, its page, the facts line and the
// proof rows. Read once per task read, for every stage that ends in the person's decision.

import type { Ctx } from "../../ctx.ts"
import type { ResolvedFactoryRun } from "../../factory-contracts.ts"
import type { Task } from "../task/store.ts"
import { approvedDigest } from "./approved-digest.ts"
import { standInPage } from "./fallback.ts"
import { readStopPage, type StopPageFile } from "./page.ts"
import { stopProof } from "./proof.ts"
import { earlierCopy, pageOlderThan } from "./record.ts"
import { reviewOlderThan } from "./review-head.ts"
import { stopState } from "./standing.ts"
import { type Stop, taskStops } from "./stops.ts"
import type { StopPage, StopView } from "./types.ts"

/** The approved page under a result that has none of its own: the pictures and the proof stand beside it. */
const standIn = (page: StopPageFile | null): StopPage | null =>
  page === null
    ? null
    : {
        name: page.name,
        file: page.file,
        revision: page.digest,
        drawnAt: page.drawnAt,
        older: null,
        changedSinceApproval: false,
        compare: false,
        standsIn: true,
      }

async function pageOf(
  ctx: Ctx,
  task: Task,
  stop: Stop,
  state: StopView["state"],
): Promise<StopPage | null> {
  const page = await readStopPage(ctx, task, stop.id)
  if (page === null) return standIn(await standInPage(ctx, task, stop))
  const approved = await approvedDigest(ctx, task, stop)
  return {
    name: page.name,
    file: page.file,
    revision: page.digest,
    drawnAt: page.drawnAt,
    older:
      task.type === "review"
        ? await reviewOlderThan(ctx, task)
        : await pageOlderThan(ctx, task, stop, page),
    // A page that came after an approval without one was never read by the person either.
    changedSinceApproval: approved === null ? state === "decided" : approved !== page.digest,
    compare: (await earlierCopy(ctx, task, stop.id, page.digest)) !== null,
  }
}

async function viewOf(
  ctx: Ctx,
  task: Task,
  stop: Stop,
  run: ResolvedFactoryRun | null,
): Promise<StopView> {
  const state = await stopState(ctx, task, stop, run)
  const { rows, facts } = await stopProof(ctx, task, stop, { run })
  return {
    stop: stop.id,
    gate: stop.gate,
    ask: stop.ask,
    state,
    page: await pageOf(ctx, task, stop, state),
    facts: state === "none" ? null : facts,
    proof: rows,
  }
}

/** Every stop of the task by its stage id, or by its step's name without a factory. */
export async function stopViews(ctx: Ctx, task: Task): Promise<Record<string, StopView>> {
  const { run, stops } = await taskStops(ctx, task)
  const views = await Promise.all(stops.map((stop) => viewOf(ctx, task, stop, run)))
  return Object.fromEntries(views.map((view) => [view.stop, view]))
}
