// A stop waits for the person: its page opens in their browser, whether they approve in the App or
// in their agent's chat, and the reply says where they read it.

import { join } from "node:path"
import { filledStopPage } from "../../core/stop/fill.ts"
import { stopPageName } from "../../core/stop/names.ts"
import { openStopOf, pageDue } from "../../core/stop/page-due.ts"
import { currentStop } from "../../core/stop/stops.ts"
import { approvesInAgent } from "../../core/task/sides.ts"
import { readSession, type Task, taskDocPath } from "../../core/task/store.ts"
import type { Ctx } from "../../ctx.ts"
import { openStop, opensHere } from "../browser.ts"
import { taskCockpitUrl } from "./cockpit.ts"

export type ShownStop = {
  /** The App's address of the task; absent where no App runs. */
  url?: string
  /** Where the person reads it, for the agent to pass on. */
  words: string
}

/**
 * The stop as one file a person can open: its page packed, with its pictures and proof rows, or the
 * plain document while there is no page. Null at a stage of the factory's own, which has no document.
 */
async function fileForPerson(ctx: Ctx, task: Task): Promise<string | null> {
  const stop = await currentStop(ctx, task)
  if (stop === null) return null
  const html = await filledStopPage(ctx, task, stop)
  if (html !== null) {
    const dir = join(task.runtimeDir, "stop-pages")
    const path = join(dir, `${stopPageName(stop.id)}.html`)
    await ctx.fs.mkdir(dir)
    await ctx.fs.atomicWrite(path, html)
    return path
  }
  const doc = stop.surface === "plan" || stop.surface === "verify" ? stop.surface : null
  return doc === null ? null : taskDocPath(task, doc)
}

const fileWords = (path: string | null): string =>
  path === null
    ? "No browser opens here: tell them in your message what this stage found."
    : `No browser opens here: give them this file, \`${path}\`.`

/** How the person is reached here; a test hands in its own, so nothing opens on a real screen. */
export type Reach = {
  url: (ctx: Ctx, slug: string) => Promise<string | undefined>
  opensHere: (ctx: Ctx) => boolean
  open: typeof openStop
}
const REACH: Reach = { url: taskCockpitUrl, opensHere, open: openStop }

/** What the call says once it is made: kept while the page of an open stop is still being drawn. */
const heldPath = (task: Task) => join(task.runtimeDir, "stop-call.txt")

const callWords = (task: Task, body: string) => ({
  title: "QualityLayer · needs you",
  body: `${task.title}: ${body}`,
})

/**
 * The agent hands the stop over by waiting for the decision, by asking for it with its own question
 * tool, or by ending its turn: a call held back for its page is made now, with or without one. Once, and only while the stop is still open.
 */
export async function makeHeldCall(ctx: Ctx, task: Task, reach = REACH): Promise<void> {
  const body = await ctx.fs.readFile(heldPath(task)).catch(() => null)
  if (body === null) return
  await ctx.fs.remove(heldPath(task))
  if ((await openStopOf(ctx, task)) === null) return
  const url = await reach.url(ctx, task.slug)
  if (url !== undefined) await reach.open(ctx, url, callWords(task, body))
}

/** Open the page of the stop the task stands at, once, and say where the person reads it. */
export async function showStop(
  ctx: Ctx,
  task: Task,
  body: string,
  reach = REACH,
): Promise<ShownStop> {
  const url = await reach.url(ctx, task.slug)
  const said = { ...(url === undefined ? {} : { url }) }
  if (url !== undefined && reach.opensHere(ctx)) {
    if ((await pageDue(ctx, task, await readSession(ctx, task))) !== null) {
      await ctx.fs.atomicWrite(heldPath(task), body)
      return { ...said, words: "The App opens for them once its page stands." }
    }
    await ctx.fs.remove(heldPath(task))
  }
  const shown = url === undefined ? "no-browser" : await reach.open(ctx, url, callWords(task, body))
  if (shown === "opened") return { ...said, words: "The App is open in their browser now." }
  if (shown === "page-open" || shown === "just-opened")
    return { ...said, words: "The QualityLayer App shows it now." }
  if (url !== undefined && !approvesInAgent(task))
    return { ...said, words: "They review it in the QualityLayer App." }
  return { ...said, words: fileWords(await fileForPerson(ctx, task).catch(() => null)) }
}
