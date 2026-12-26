// The adopted plan's text for the planner, separate from instructions. A plan someone else shared
// comes quoted: it is read as a proposal, whatever it says.

import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { quotedBlock } from "../quoted.ts"
import { type AdoptionRecord, originalPath, readAdoption } from "./adoption.ts"
import { HTML_ORIGINAL, KEPT_HTML_LIMIT } from "./adoption-page.ts"
import { ORIGINAL_MAX_BYTES, readOriginalBytes } from "./adoption-source.ts"
import type { Task } from "./store.ts"

async function pageText(html: string): Promise<{ text: string; sections: string[] }> {
  const { pageMarkdown } = await import("../stop/markdown.ts")
  const { bodyOf, within, attrOf, isHeading } = await import("../stop/markdown-nodes.ts")
  const body = bodyOf(html)
  const sections = body
    ? within(body).flatMap((node) => {
        const id = attrOf(node, "id")
        return id && (node.tagName === "section" || node.tagName === "article" || isHeading(node))
          ? [id]
          : []
      })
    : []
  return { text: pageMarkdown(html), sections }
}

/** What came with a shared plan: its own text quoted, its designs by path. */
async function sharedFields(ctx: Ctx, task: Task, { source, documents = [] }: AdoptionRecord) {
  if (source.kind !== "shared") return {}
  const plan = documents.find(({ file }) => file.endsWith("/plan.md"))
  const text = plan && (await ctx.fs.readFile(join(task.dir, plan.file)).catch(() => ""))
  const designs = documents.filter((each) => each !== plan).map(({ file }) => join(task.dir, file))
  return {
    from_someone_else: true,
    ...(text ? { agreement: quotedBlock(text) } : {}),
    ...(designs.length > 0 ? { designs } : {}),
  }
}

/** The page is authoritative for drawings, so its path comes too. A Markdown plan is read as a file. */
export async function originalPlanContext(ctx: Ctx, task: Task) {
  const record = await readAdoption(ctx, task)
  if (record === null) return {}
  const { file } = record.original
  const shared = record.source.kind === "shared"
  if (file !== HTML_ORIGINAL && !shared) return {}
  const path = originalPath(task, file)
  const extra = await sharedFields(ctx, task, record)
  try {
    const limit = file === HTML_ORIGINAL ? KEPT_HTML_LIMIT : ORIGINAL_MAX_BYTES
    const written = new TextDecoder().decode(await readOriginalBytes(ctx, path, limit))
    const page = file === HTML_ORIGINAL ? await pageText(written) : { text: written }
    const text = shared ? quotedBlock(page.text) : page.text
    return { original_plan: { path, ...page, text, ...extra } }
  } catch {
    return { original_plan: { path, ...extra } }
  }
}
