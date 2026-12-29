// A stop waits for the person: its page opens in their browser, whether they approve in the App or
// in their agent's chat, and the reply says where they read it.

import { join } from "node:path"
import { showStopPage } from "../../core/stop/decision.ts"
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
    // Named in the chat it stands in front of the person: their approval there is of this version.
    await showStopPage(ctx, task, stop).catch(() => null)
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

/** A call still to be made: its page is being drawn, or it did not arrive. It belongs to one stop. */
type HeldCall = { stop: string; body: string }
const heldPath = (task: Task) => join(task.runtimeDir, "stop-call.json")

async function holdCall(ctx: Ctx, task: Task, body: string): Promise<void> {
  const open = await openStopOf(ctx, task)
  if (open === null) return
  const held: HeldCall = { stop: open.stop.id, body }
  await ctx.fs.atomicWrite(heldPath(task), JSON.stringify(held))
}

const callWords = (task: Task, body: string) => ({
  title: "QualityLayer · needs you",
  body: `${task.title}: ${body}`,
})

type Call = ShownStop & { arrived: boolean }

/** Call the person now: whether that arrived, and where they read the stop. */
async function call(
  ctx: Ctx,
  task: Task,
  to: { url: string | undefined; body: string; reach: Reach },
): Promise<Call> {
  const { url, body, reach } = to
  const said = url === undefined ? {} : { url }
  const shown = url === undefined ? "no-browser" : await reach.open(ctx, url, callWords(task, body))
  if (shown === "opened")
    return { ...said, arrived: true, words: "The App is open in their browser now." }
  if (shown === "page-open" || shown === "just-opened")
    return { ...said, arrived: true, words: "The QualityLayer App shows it now." }
  if (url !== undefined && !approvesInAgent(task))
    return { ...said, arrived: false, words: "They review it in the QualityLayer App." }
  const file = await fileForPerson(ctx, task).catch(() => null)
  return { ...said, arrived: false, words: fileWords(file) }
}

/**
 * The agent hands the stop over by waiting for the decision, by asking for it with its own question
 * tool, or by ending its turn: a held call is made now, with or without its page. It is used up once it
 * arrived or its stop is no longer open; else the next hand-over makes it, and the reply says where
 * the person reads the stop meanwhile. Under a lock: two hand-overs at once make one call.
 */
export async function makeHeldCall(ctx: Ctx, task: Task, reach = REACH): Promise<ShownStop | null> {
  const path = heldPath(task)
  if (!(await ctx.fs.exists(path))) return null
  return ctx.fs.withLock(`${path}.lock`, async () => {
    const raw = await ctx.fs.readFile(path).catch(() => null)
    if (raw === null) return null
    const held = JSON.parse(raw) as HeldCall
    if ((await openStopOf(ctx, task))?.stop.id !== held.stop) {
      await ctx.fs.remove(path)
      return null
    }
    const url = await reach.url(ctx, task.slug)
    const { arrived, ...shown } = await call(ctx, task, { url, body: held.body, reach })
    if (!arrived) return shown
    await ctx.fs.remove(path)
    return null
  })
}

/** Open the page of the stop the task stands at, once, and say where the person reads it. */
export async function showStop(
  ctx: Ctx,
  task: Task,
  body: string,
  reach = REACH,
): Promise<ShownStop> {
  const url = await reach.url(ctx, task.slug)
  const opens = url !== undefined && reach.opensHere(ctx)
  if (opens && (await pageDue(ctx, task, await readSession(ctx, task))) !== null) {
    await holdCall(ctx, task, body)
    return { url, words: "The App opens for them once its page stands." }
  }
  // This call replaces the one held before; only one that did not arrive is left for the hand-over.
  if (opens) await ctx.fs.remove(heldPath(task))
  const { arrived, ...shown } = await call(ctx, task, { url, body, reach })
  if (opens && !arrived) await holdCall(ctx, task, body)
  return shown
}
