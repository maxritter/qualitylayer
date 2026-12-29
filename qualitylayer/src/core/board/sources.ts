import { createHash } from "node:crypto"
import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { DESIGN_ENTRY, lastingDoc } from "../artifact/format.ts"
import { listLasting } from "../artifact/lasting-list.ts"
import type { RepoRef } from "../paths.ts"
import { listTasks } from "../task/store.ts"
import type { BoardContext } from "./types.ts"

const digest = (text: string) => createHash("sha256").update(text).digest("hex")
async function planSources(ctx: Ctx, repo: RepoRef) {
  const sources: BoardContext[] = []
  for (const t of await listTasks(ctx, repo)) {
    if (t.type !== "chat") continue
    const file = join(t.dir, "chat-plan.md")
    if (!(await ctx.fs.exists(file))) continue
    const bytes = await ctx.fs.readRegularFile?.(file, 256000).catch(() => null)
    if (bytes)
      sources.push({
        kind: "plan",
        ref: `${repo.id}~${t.slug}`,
        text: t.title,
        section: "chat-plan.md",
        revision: digest(new TextDecoder().decode(bytes)),
      })
  }
  return sources
}
async function artifactSources(repo: RepoRef) {
  const sources: BoardContext[] = []
  for (const entry of await listLasting(repo.root)) {
    if (!entry.ok) continue
    for (const page of entry.read.config.kind === "design" ? [DESIGN_ENTRY] : entry.read.pages)
      sources.push({
        kind: "artifact",
        ref: lastingDoc(entry.name, page),
        text: `${entry.read.config.title} · ${page}`,
      })
  }
  return sources
}
export async function boardSources(ctx: Ctx, repo: RepoRef) {
  return (await Promise.all([planSources(ctx, repo), artifactSources(repo)])).flat()
}

function resolveSource(ref: BoardContext, available: BoardContext[]) {
  const source = available.find((x) => x.kind === ref.kind && x.ref === ref.ref)
  if (!source) throw Error(`Choose an existing source in this project: ${ref.text.slice(0, 100)}`)
  if (ref.revision && source.revision !== ref.revision)
    throw Error("The linked source changed. Reselect it before starting.")
  if (source.revision) ref.revision = source.revision
  if (ref.kind === "plan") ref.section = "chat-plan.md"
}

export async function resolveSources(ctx: Ctx, repo: RepoRef, items: BoardContext[]) {
  const refs = items.filter((c) => c.kind === "plan" || c.kind === "artifact")
  if (!refs.length) return
  const kinds = new Set(refs.map((x) => x.kind))
  const available = (
    await Promise.all([
      kinds.has("plan") ? planSources(ctx, repo) : [],
      kinds.has("artifact") ? artifactSources(repo) : [],
    ])
  ).flat()
  for (const ref of refs) resolveSource(ref, available)
}
