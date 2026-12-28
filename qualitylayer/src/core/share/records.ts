// What this computer remembers of the pages a project shared or opened: `sharing.json` in the
// project's runtime folder, readable by the person alone. A link's password and claim address are
// the sender's, so they are here and nowhere else.

import { basename, join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { folderArtifactOf, lastingDocOf } from "../artifact/format.ts"
import { projectRuntimeDir } from "../paths.ts"
import type { LastVersion } from "./lineage.ts"
import { linkId } from "./link.ts"
import { withinCaps, writtenPages } from "./record-caps.ts"
import { joined, type KeptLink, linksOf } from "./record-links.ts"
import { standsHere } from "./record-place.ts"
import type { SharedComment } from "./types.ts"

/** One page: an artifact (`project:<name>`, `library:<name>`) or a task's (`task:<slug>/<name>`). */
export type SharedPage = LastVersion & {
  page: string
  title: string
  at: number
  /** Every link to it that still works, the newest first. */
  links: KeptLink[]
  /** The digest of the page as it was opened, where `content` says that the next share is a new version. */
  opened?: string
  /** The shared plan that brought this design, by the plan's lineage. */
  from?: string
  /**
   * `vetted`: its folder was looked through for files an agent takes instructions from. `renamed`: those
   * that came with it, by their name then; `unsure`: those that may have, and stand there still.
   */
  received?: {
    at: number
    comments: SharedComment[]
    vetted?: true
    renamed?: string[]
    unsure?: string[]
    /** The folder of the version before, whose name no version is put under any more. */
    beside?: string
    /** It is being written now, or that broke off. */
    opening?: true
  }
}

/** The name of a project's artifact here: one in the Library is another page than one on this computer. */
export const artifactPage = (name: string, library: boolean): string =>
  `${library ? "library" : "project"}:${name}`

export const isLibraryPage = (page: string): boolean => page.startsWith("library:")

/** The name of a task's page at a stop, or of one of its designs. */
export const taskPage = (slug: string, name: string): string => `task:${slug}/${name}`

export type Address = { scope: "task" | "project"; id: string; file: string }
export type Place = { repoId: string; page: string }

/** The record of a page by the address the App knows it by. */
export function placeOfAddress({ scope, id, file }: Address): Place {
  const name = folderArtifactOf(file)?.name ?? basename(file, ".html")
  if (scope === "project")
    return { repoId: id, page: artifactPage(name, lastingDocOf(file) !== null) }
  const [repoId = "", slug = ""] = id.split("~")
  return { repoId, page: taskPage(slug, name) }
}

const fileOf = (ctx: Ctx, repoId: string) => join(projectRuntimeDir(ctx, repoId), "sharing.json")

/** Every project that ever shared or opened a page here, also one the App does not list. */
export async function sharingProjects(ctx: Ctx): Promise<string[]> {
  const dir = join(ctx.home, "projects")
  if (!(await ctx.fs.exists(dir))) return []
  const ids = await ctx.fs.readdir(dir)
  const shares = await Promise.all(ids.map((id) => ctx.fs.exists(fileOf(ctx, id))))
  return ids.filter((_, at) => shares[at])
}

const TEXTS = ["page", "title", "content"] as const

type StoredPage = Omit<SharedPage, "links"> & { links?: unknown; link?: unknown; linked?: unknown }

const isPage = (value: unknown): value is StoredPage => {
  const page = value as Partial<SharedPage> | null
  return (
    TEXTS.every((field) => typeof page?.[field] === "string") &&
    typeof page?.at === "number" &&
    typeof page.lineage?.id === "string"
  )
}

function readPage(stored: StoredPage, now: number): SharedPage {
  const { link: _link, linked: _linked, ...page } = stored
  return { ...page, links: linksOf(stored, now) }
}

export async function sharedPages(ctx: Ctx, repoId: string): Promise<SharedPage[]> {
  const path = fileOf(ctx, repoId)
  if (!(await ctx.fs.exists(path))) return []
  const saved = await ctx.fs
    .readFile(path)
    .then((text) => JSON.parse(text) as { v?: unknown; pages?: unknown })
    .catch(() => null)
  if (saved?.v !== 1 || !Array.isArray(saved.pages)) return []
  const now = ctx.clock.now()
  return saved.pages.filter(isPage).map((page) => readPage(page, now))
}

export const sharedPage = async (ctx: Ctx, repoId: string, page: string) =>
  (await sharedPages(ctx, repoId)).find((each) => each.page === page)

async function change(
  ctx: Ctx,
  repoId: string,
  edit: (pages: SharedPage[]) => SharedPage[],
  /** The page this is about: it stays, whatever else has to go. */
  about?: string,
): Promise<void> {
  const path = fileOf(ctx, repoId)
  await ctx.fs.mkdir(projectRuntimeDir(ctx, repoId))
  await ctx.fs.withLock(`${path}.lock`, async () => {
    const pages = edit(await sharedPages(ctx, repoId))
    const kept = await withinCaps(pages, (page) => page === about || standsHere(ctx, repoId, page))
    await ctx.fs.atomicWrite(path, writtenPages(kept), { mode: 0o600 })
  })
}

const put = (
  ctx: Ctx,
  repoId: string,
  page: Omit<SharedPage, "links">,
  made: (before: SharedPage | undefined) => SharedPage,
): Promise<void> =>
  change(
    ctx,
    repoId,
    (pages) => {
      const before = pages.find((each) => each.page === page.page)
      return [...pages.filter((each) => each !== before), made(before)]
    },
    page.page,
  )

/** Saves what is known of a page now. Its links stay by themselves, whoever writes the page. */
export const saveSharedPage = (
  ctx: Ctx,
  repoId: string,
  page: Omit<SharedPage, "links">,
): Promise<void> =>
  put(ctx, repoId, page, (before) => ({ ...page, links: joined(before?.links ?? []) }))

/** Forgets a page that never came; one with a link that works is still known by it. */
export const forgetPage = (ctx: Ctx, repoId: string, name: string): Promise<void> =>
  change(ctx, repoId, (pages) =>
    pages.filter((each) => each.page !== name || each.links.length > 0),
  )

/**
 * Adds a link that was just made. `from` is the version the page had when its making began, if any:
 * where the record moved on meanwhile, it keeps the later version and gets the link alone.
 */
export const saveSharedLink = (
  ctx: Ctx,
  repoId: string,
  page: Omit<SharedPage, "links">,
  { link, from }: { link: KeptLink; from: string | undefined },
): Promise<void> =>
  put(ctx, repoId, page, (before) => ({
    ...(before && before.lineage.revision !== from ? before : page),
    links: joined([link], before?.links),
  }))

const eachLink = (
  ctx: Ctx,
  repoId: string,
  id: string,
  edit: (link: KeptLink) => KeptLink[],
): Promise<void> =>
  change(ctx, repoId, (pages) =>
    pages.map((page) => ({
      ...page,
      links: page.links.flatMap((link) => (linkId(link.url) === id ? edit(link) : [link])),
    })),
  )

/** The link stays in its page's record until its address is known to be closed. */
export const markDeleting = (ctx: Ctx, repoId: string, id: string): Promise<void> =>
  eachLink(ctx, repoId, id, (link) => [{ ...link, deleting: true }])

export const forgetLink = (ctx: Ctx, repoId: string, id: string): Promise<void> =>
  eachLink(ctx, repoId, id, () => [])

/** The folder of a received page was looked through, with this result. */
export const markVetted = (
  ctx: Ctx,
  repoId: string,
  name: string,
  { renamed, unsure }: { renamed: readonly string[]; unsure: readonly string[] },
): Promise<void> =>
  change(ctx, repoId, (pages) =>
    pages.map((page) => {
      if (page.page !== name || page.received === undefined) return page
      const more = {
        ...(renamed.length > 0 ? { renamed: [...renamed] } : {}),
        ...(unsure.length > 0 ? { unsure: [...unsure] } : {}),
      }
      return { ...page, received: { ...page.received, vetted: true, ...more } }
    }),
  )

const linksAt = (pages: SharedPage[], name: string) =>
  pages.find((each) => each.page === name)?.links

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
      .map((each) =>
        each.page === old
          ? { ...each, page: next, links: joined(each.links, linksAt(pages, next)) }
          : each,
      ),
  )
}
