// What a command's reply says of the stop's page: which file it is, and the one move when it is
// missing, broken or older than the code. It never holds the stop: without a page the person reads
// the plain document.

import type { Ctx } from "../../ctx.ts"
import type { Task } from "../task/store.ts"
import { showStopPage } from "./decision.ts"
import { stopPageName } from "./names.ts"
import { lookAtStopPage } from "./page.ts"
import { pageOlderThan, stampStopPage } from "./record.ts"
import { stopState } from "./standing.ts"
import { currentStop, type Stop, taskStops } from "./stops.ts"

type PageReply = {
  file: string
  state: "missing" | "broken" | "older" | "ready"
  /** The task's files that changed after it was drawn. */
  older?: string[]
  /** The move in words; empty while the page is ready. */
  words: string
}

const NAMED = 3

const listed = (files: readonly string[]): string =>
  `${files.slice(0, NAMED).join(", ")}${files.length > NAMED ? ` and ${files.length - NAMED} more` : ""}`

/** The page of a stop as it stands. Only reads. */
async function pageReply(ctx: Ctx, task: Task, stop: Stop): Promise<PageReply> {
  const { page, broken } = await lookAtStopPage(ctx, task, stop.id)
  if (broken !== undefined)
    return {
      file: broken.file,
      state: "broken",
      words: `The App cannot show \`${broken.file}\`: ${broken.why.replace(/\.$/, "")}. Correct it; until then the person reads the plain document. Nothing waits for it.`,
    }
  if (page === null && stop.noPage) return { file: "", state: "ready", words: "" }
  if (page === null) {
    const file = `artifacts/${stopPageName(stop.id)}.html`
    const ask = stop.ask === null ? "" : ` It is for this: ${stop.ask}`
    return {
      file,
      state: "missing",
      words: `The page the person reads here is not drawn yet: draw \`${file}\` now, as *Draw the page* in the brief says.${ask} They are called once it stands.`,
    }
  }
  const older = await pageOlderThan(ctx, task, stop, page)
  if (older === null) return { file: page.file, state: "ready", words: "" }
  return {
    file: page.file,
    state: "older",
    older,
    words: `\`${page.file}\` is older than the code (${listed(older)}): redraw what moved. When it still tells the truth, run \`qualitylayer artifact show ${page.name}\`.`,
  }
}

/** In a reply: the page and the move that is left on it; nothing while the page is ready. */
export type PageField = { page?: { file: string; do: string } }

export const pageFields = (page: PageReply | null): PageField =>
  page === null || page.state === "ready" ? {} : { page: { file: page.file, do: page.words } }

/**
 * Record the page as this command sees it, and say what is left to do on it; null without a stop. The
 * version counts as shown to the person, unless the reply is for the agent alone.
 */
export async function notedPage(
  ctx: Ctx,
  task: Task,
  stop: Stop | null,
  options: { agentOnly?: true } = {},
): Promise<PageReply | null> {
  if (stop === null) return null
  await stampStopPage(ctx, task, stop).catch(() => null)
  if (!options.agentOnly) await showStopPage(ctx, task, stop).catch(() => null)
  return pageReply(ctx, task, stop)
}

/** For `next`, which changes nothing: the page of the stop the person reads now. */
export async function openPageFields(ctx: Ctx, task: Task): Promise<PageField> {
  const stop = await currentStop(ctx, task)
  if (stop === null) return {}
  const { run } = await taskStops(ctx, task)
  return (await stopState(ctx, task, stop, run)) === "open"
    ? pageFields(await pageReply(ctx, task, stop))
    : {}
}
