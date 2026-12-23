// What the task's drawn page says in its own words: first, as the lead of its commit message and its
// Jira summary, and whole, for the pull request and the plain Verify file. Once the person approved,
// those words are the version they read: a page drawn since tells nothing to anyone.

import type { Ctx } from "../../ctx.ts"
import { planSummary } from "../ship/pr-text.ts"
import { type Task, taskDocPath } from "../task/store.ts"
import { pageInApproval } from "./approved-digest.ts"
import { pageLead } from "./markdown.ts"
import { readStopPage } from "./page.ts"
import { readPageCopy, readStopRecord } from "./record.ts"
import { finalStop, planStop, type Stop } from "./stops.ts"

const textAt = (ctx: Ctx, path: string): Promise<string> => ctx.fs.readFile(path).catch(() => "")

async function keptVersion(ctx: Ctx, task: Task, stop: Stop, digest: string) {
  const record = await readStopRecord(ctx, task, stop.id)
  return record?.approved?.digest === digest ? readPageCopy(ctx, task, stop.id, "approved") : null
}

/**
 * The version of the page that tells the story to other people. With an approval it is the one the
 * decision names: its kept copy, else the file while it still is that version, else null, and the
 * step's plain document speaks. Without an approval it is the page as it is now; undefined for none.
 */
export async function toldPage(
  ctx: Ctx,
  task: Task,
  stop: Stop,
): Promise<string | null | undefined> {
  const approved = await pageInApproval(ctx, task, stop)
  if (approved === null) return null
  const kept = approved === undefined ? null : await keptVersion(ctx, task, stop, approved)
  if (kept !== null) return kept
  const page = await readStopPage(ctx, task, stop.id)
  if (approved === undefined) return page === null ? undefined : textAt(ctx, page.path)
  return page?.digest === approved ? textAt(ctx, page.path) : null
}

/** The opening paragraph of one stop's page as it is now; empty without a page or without words on it. */
export async function stopLead(ctx: Ctx, task: Task, stop: string): Promise<string> {
  const page = await readStopPage(ctx, task, stop)
  return page === null ? "" : pageLead(await textAt(ctx, page.path))
}

/**
 * The opening paragraph of the result page, or the Verify file's reason where the approved page is
 * not there; else that of the Plan's page. Empty while none has words.
 */
export async function drawnLead(ctx: Ctx, task: Task): Promise<string> {
  const [result, plan] = [await finalStop(ctx, task), await planStop(ctx, task)]
  const told = result === null ? undefined : await toldPage(ctx, task, result)
  const lead =
    told === null
      ? planSummary(await textAt(ctx, taskDocPath(task, "verify")))
      : pageLead(told ?? "")
  return lead || pageLead((plan && (await toldPage(ctx, task, plan))) ?? "")
}
