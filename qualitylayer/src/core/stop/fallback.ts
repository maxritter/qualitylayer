// The result without a page of its own: the approved page, with the pictures of the running product and,
// like every result, its proof. Without an approved page either the person reads the plain document.

import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { agentFileOf } from "../docs/names.ts"
import { screenRows } from "../review/screens-store.ts"
import type { Task } from "../task/store.ts"
import { packed, readStopPage, type StopPageFile } from "./page.ts"
import { attrOf, elementsOf, escapeHtml, splice } from "./splice.ts"
import { finalStop, hasResults, planStop, type Stop } from "./stops.ts"

const PICTURES_SHOWN = 12

/** The approved page, where it stands in for the page `stop` does not have; null anywhere else. */
export async function standInPage(ctx: Ctx, task: Task, stop: Stop): Promise<StopPageFile | null> {
  if (!hasResults(task, stop) || (await finalStop(ctx, task))?.id !== stop.id) return null
  // Until version 17: a result written under 16.0 is whole in its own document.
  if (await ctx.fs.exists(join(task.dir, agentFileOf("verify")))) return null
  const plan = await planStop(ctx, task)
  return plan === null ? null : readStopPage(ctx, task, plan.id)
}

/** The recorded pictures, the newest of each name. */
export async function picturesOf(ctx: Ctx, task: Task): Promise<{ file: string; label: string }[]> {
  const latest = new Map<string, string>()
  for (const row of await screenRows(ctx, task).catch(() => []))
    if (row.kind === "picture" && row.file)
      latest.set("key" in row && typeof row.key === "string" ? row.key : row.file, row.file)
  return [...latest].slice(-PICTURES_SHOWN).map(([name, file]) => ({
    file,
    label: name.replace(/^evidence\/|\.png$/g, "").replace(/[-_]+/g, " "),
  }))
}

/** The same as a part of the page, without those it shows already. */
async function picturesHtml(ctx: Ctx, task: Task, html: string): Promise<string> {
  const pictures = (await picturesOf(ctx, task)).filter(({ file }) => !html.includes(file))
  const figures = pictures.map(({ file, label: name }) => {
    const label = escapeHtml(name)
    return `<figure><img data-ql-evidence="${escapeHtml(file)}" alt="${label}"><figcaption>${label}</figcaption></figure>`
  })
  return figures.length === 0
    ? ""
    : `<style>:where(.ql-pictures figure){margin:0 0 32px}:where(.ql-pictures img){max-width:100%;height:auto}</style><section class="ql-pictures" id="ql-pictures" data-screen-label="In the running product"><h2>In the running product</h2>${figures.join("")}</section>`
}

/** Where a part goes that follows the page's own: before its proof, else at the end of its main part. */
function endOfParts(html: string): number {
  const elements = elementsOf(html)
  const proof = elements.find((element) => attrOf(element, "data-ql-proof") !== undefined)
  const main = elements.find(({ tagName }) => tagName === "main")
  const body = elements.find(({ tagName }) => tagName === "body")
  return (
    proof?.sourceCodeLocation?.startOffset ??
    main?.sourceCodeLocation?.endTag?.startOffset ??
    body?.sourceCodeLocation?.endTag?.startOffset ??
    html.length
  )
}

export async function resultFallback(
  ctx: Ctx,
  task: Task,
  stop: Stop,
): Promise<{ html: string } | null> {
  const page = await standInPage(ctx, task, stop)
  const html = page === null ? null : await packed(ctx, page).catch(() => null)
  if (html === null) return null
  const at = endOfParts(html)
  return { html: splice(html, [{ from: at, to: at, text: await picturesHtml(ctx, task, html) }]) }
}
