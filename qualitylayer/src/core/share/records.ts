// What this computer remembers of the pages a project shared or opened: `sharing.json` in the
// project's runtime folder, readable by the person alone. A link's password and claim address are
// the sender's, so they are here and nowhere else.

import { basename, join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { folderArtifactOf } from "../artifact/format.ts"
import { SHARED_PAGES_KEPT, SHARED_PAGES_MAX_BYTES } from "../home-caps.ts"
import { projectRuntimeDir } from "../paths.ts"
import type { LastVersion } from "./lineage.ts"
import type { SharedComment, ShareLink } from "./types.ts"

/** One page: an artifact (`project:<name>`, `library:<name>`) or a task's (`task:<slug>/<name>`). */
export type SharedPage = LastVersion & {
  page: string
  title: string
  at: number
  link?: ShareLink
  /** The digest of what the page held when the link was made; an exported file moves `content` on. */
  linked?: string
  /** The digest of the page as it was opened, where `content` says that the next share is a new version. */
  opened?: string
  /** The shared plan that brought this design, by the plan's lineage. */
  from?: string
  received?: { at: number; comments: SharedComment[] }
}

/** The name of a project's artifact here: one in the Library is another page than one on this computer. */
export const artifactPage = (name: string, library: boolean): string =>
  `${library ? "library" : "project"}:${name}`

export const isLibraryPage = (page: string): boolean => page.startsWith("library:")

/** The name of a task's page at a stop, or of one of its designs. */
export const taskPage = (slug: string, name: string): string => `task:${slug}/${name}`

const fileOf = (ctx: Ctx, repoId: string) => join(projectRuntimeDir(ctx, repoId), "sharing.json")

const TEXTS = ["page", "title", "content"] as const

const isPage = (value: unknown): value is SharedPage => {
  const page = value as Partial<SharedPage> | null
  return (
    TEXTS.every((field) => typeof page?.[field] === "string") &&
    typeof page?.at === "number" &&
    typeof page.lineage?.id === "string"
  )
}

export async function sharedPages(ctx: Ctx, repoId: string): Promise<SharedPage[]> {
  const path = fileOf(ctx, repoId)
  if (!(await ctx.fs.exists(path))) return []
  const saved = await ctx.fs
    .readFile(path)
    .then((text) => JSON.parse(text) as { v?: unknown; pages?: unknown })
    .catch(() => null)
  return saved?.v === 1 && Array.isArray(saved.pages) ? saved.pages.filter(isPage) : []
}

export const sharedPage = async (ctx: Ctx, repoId: string, page: string) =>
  (await sharedPages(ctx, repoId)).find((each) => each.page === page)

/** The pages that fit; the oldest go first, and the person's own before what came from someone else. */
function withinCaps(pages: SharedPage[]): string {
  const theirs = ({ received }: SharedPage) => (received === undefined ? 0 : 1)
  const kept = [...pages]
    .sort((a, b) => theirs(b) - theirs(a) || b.at - a.at)
    .slice(0, SHARED_PAGES_KEPT)
  for (;;) {
    const text = `${JSON.stringify({ v: 1, pages: kept }, null, 2)}\n`
    if (kept.length <= 1 || Buffer.byteLength(text) <= SHARED_PAGES_MAX_BYTES) return text
    kept.pop()
  }
}

async function change(
  ctx: Ctx,
  repoId: string,
  edit: (pages: SharedPage[]) => SharedPage[],
): Promise<void> {
  const path = fileOf(ctx, repoId)
  await ctx.fs.mkdir(projectRuntimeDir(ctx, repoId))
  await ctx.fs.withLock(`${path}.lock`, async () => {
    await ctx.fs.atomicWrite(path, withinCaps(edit(await sharedPages(ctx, repoId))), {
      mode: 0o600,
    })
  })
}

export const saveSharedPage = (ctx: Ctx, repoId: string, page: SharedPage): Promise<void> =>
  change(ctx, repoId, (pages) => [...pages.filter((each) => each.page !== page.page), page])

/** A renamed artifact stays the page it was: its next version is still one of the same thing. */
export async function renameSharedArtifact(
  ctx: Ctx,
  repoId: string,
  from: string,
  to: string,
): Promise<void> {
  // A page inside a folder is not the artifact itself.
  if (folderArtifactOf(from) !== null) return
  const [old, next] = [from, to].map((file) => artifactPage(basename(file, ".html"), false))
  if (old === undefined || next === undefined) return
  if ((await sharedPage(ctx, repoId, old)) === undefined) return
  await change(ctx, repoId, (pages) =>
    pages
      .filter((each) => each.page !== next)
      .map((each) => (each.page === old ? { ...each, page: next } : each)),
  )
}
