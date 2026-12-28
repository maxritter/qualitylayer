// Every link of this computer, over all its projects, and what happens to one: listed from the records
// alone, looked at where a page may have changed, and deleted with the person's ShipStatic key.

import {
  accountLink,
  accountLinks,
  askDeletion,
  lookUntilGone,
  notHeld,
} from "../core/share/account.ts"
import { noKey, readAccountKey, type ShownKey, shownAccountKey } from "../core/share/account-key.ts"
import { linkId, sharedPageUrl } from "../core/share/link.ts"
import { findLinks, type LinkFilter, type LinkPage, pagesOfLinks } from "../core/share/link-list.ts"
import { deletingLinks, forgetDeleting, keepDeleting } from "../core/share/pending-links.ts"
import type { KeptLink } from "../core/share/record-links.ts"
import {
  forgetLink,
  markDeleting,
  type SharedPage,
  sharedPages,
  sharingProjects,
} from "../core/share/records.ts"
import { shareRefused } from "../core/share/refusal.ts"
import { oneMinute, type Patience } from "../core/share/ship-client.ts"
import type { SharedLink, SharedLinks, ShareKind } from "../core/share/types.ts"
import { type Ctx, ok, type Result } from "../ctx.ts"
import type { Project } from "./api-types.ts"
import { registeredProjects } from "./project-registry.ts"
import { currentVersion, digestAs } from "./share-page.ts"
import { targetOfRecord } from "./share-target.ts"

const SEPARATOR = "/"
const keyOf = (project: Project, { page }: SharedPage) => `${project.id}${SEPARATOR}${page}`

/** What a link made before version 16 shows, from the name of its page alone. */
function kindOf(page: string): ShareKind {
  if (page.endsWith("/page-plan")) return "plan"
  return page.endsWith("/page-verify") ? "verify" : "artifact"
}

function listed(project: Project, page: SharedPage, link: KeptLink): SharedLink {
  const { url, at, ends, password, deletable = false, deleting } = link
  return {
    ...{ id: linkId(url), url, page: keyOf(project, page), title: page.title },
    ...{ projectId: project.id, projectName: project.name },
    kind: link.kind ?? kindOf(page.page),
    round: link.round ?? page.lineage.round,
    pages: link.pages ?? 1,
    ...{ at, ends, locked: password !== undefined, deletable },
    ...(password === undefined ? {} : { passwordKnown: true }),
    ...(deleting ? { deleting } : {}),
  }
}

/** A project whose folder is gone, or that a command shared from and the App never listed, has its links too. */
async function projectsHere(ctx: Ctx): Promise<Project[]> {
  const [ids, known] = await Promise.all([sharingProjects(ctx), registeredProjects(ctx)])
  return ids.map(
    (id) =>
      known.find((project) => project.id === id) ?? {
        ...{ id, name: id.replace(/-[0-9a-f]{6,}$/, ""), paths: [], lastSeen: 0 },
      },
  )
}

export async function linksHere(ctx: Ctx): Promise<SharedLink[]> {
  const found = await Promise.all(
    (await projectsHere(ctx)).map(async (project) =>
      (await sharedPages(ctx, project.id)).flatMap((page) =>
        page.links.map((link) => listed(project, page, link)),
      ),
    ),
  )
  return found.flat().sort((a, b) => b.at - a.at)
}

/** `elsewhere`: also links no record here names, while they are being deleted. */
export type LinkQuery = Omit<LinkFilter, "now"> & {
  page?: number
  size?: number
  elsewhere?: boolean
}

const counted = (links: SharedLink[], pages: LinkPage[]) => ({
  links: links.length,
  pages: pages.length,
})

/** The links that answer `query`; with a `size`, those of that many shared pages. */
export async function listLinks(ctx: Ctx, query: LinkQuery = {}): Promise<SharedLinks> {
  const { page = 0, size, elsewhere = false, ...filter } = query
  const [here, going, { key }] = await Promise.all([
    linksHere(ctx),
    elsewhere ? deletingLinks(ctx) : [],
    readAccountKey(ctx),
  ])
  const all = [...here, ...going].sort((a, b) => b.at - a.at)
  const matched = findLinks(all, { ...filter, now: ctx.clock.now() })
  const pages = pagesOfLinks(matched)
  return {
    key: key !== null,
    links: size === undefined ? matched : pages.slice(page * size, (page + 1) * size).flat(),
    total: counted(all, pagesOfLinks(all)),
    matched: counted(matched, pages),
  }
}

/** The key as it is shown, and how many links here only it can delete because they have no end. */
export async function keyState(ctx: Ctx): Promise<ShownKey & { noEnd: number }> {
  const [shown, links] = await Promise.all([shownAccountKey(ctx), linksHere(ctx)])
  return { ...shown, noEnd: links.filter(({ ends }) => ends === null).length }
}

/** The links other computers made with the same key; those being deleted from here are in the list already. */
export async function linksElsewhere(ctx: Ctx): Promise<Result<{ links: SharedLink[] }>> {
  const { key } = await readAccountKey(ctx)
  if (key === null) return ok({ links: [] })
  const all = await accountLinks(ctx, key)
  if (!all.ok) return all
  const listedHere = [...(await linksHere(ctx)), ...(await deletingLinks(ctx))]
  const here = new Set(listedHere.map(({ id }) => id))
  return ok({ links: all.data.filter(({ id }) => !here.has(id)) })
}

async function changedOn(ctx: Ctx, key: string): Promise<string[]> {
  const at = key.indexOf(SEPARATOR)
  const [id, name] = [key.slice(0, at), key.slice(at + 1)]
  const project = (await registeredProjects(ctx)).find((each) => each.id === id)
  const page = project && (await sharedPages(ctx, id)).find((each) => each.page === name)
  if (!project || !page || page.links.length === 0) return []
  const found = await targetOfRecord(ctx, project, name)
  const now = found && (await currentVersion(ctx, found.target))
  if (!now?.ok) return []
  return page.links
    .filter((link) => link.holds !== digestAs(now.data.gathered, link))
    .map(({ url }) => linkId(url))
}

/** The links of these shared pages that show an older version of their page. It reads the pages themselves. */
export async function changedLinks(ctx: Ctx, keys: readonly string[]): Promise<string[]> {
  const changed: string[] = []
  for (const key of keys) changed.push(...(await changedOn(ctx, key).catch(() => [])))
  return changed
}

/** A link's name in what somebody gives: its address, or the name itself. */
export function idIn(given: string): string | null {
  const text = given.trim()
  const url =
    sharedPageUrl(text) ??
    sharedPageUrl(`https://${text.replace(/\.shipstatic\.com\/?$/, "")}.shipstatic.com/`)
  return url === null ? null : linkId(url)
}

const notHere = () =>
  shareRefused("not_here", "This link is not in the list of this computer. It may have ended.")
const onlyEnds = () =>
  shareRefused(
    "refused",
    "This link was made without a ShipStatic key, so it cannot be deleted. It ends by itself.",
  )

/** How long the address is looked at after ShipStatic accepted: alone, and as one of several. */
const LOOK_MS = { one: 15_000, several: 3000 }

export type DeleteAsk = { id: string; several?: boolean; elsewhere?: boolean }

/** The password of one link this computer made, for the person who asks for it by name. */
export async function linkPassword(ctx: Ctx, id: string): Promise<Result<{ password: string }>> {
  for (const repoId of await sharingProjects(ctx))
    for (const { links } of await sharedPages(ctx, repoId)) {
      const password = links.find(({ url }) => linkId(url) === id)?.password
      if (password !== undefined) return ok({ password })
    }
  return shareRefused("not_here", "This computer does not know a password of this link.")
}

type Found = {
  link: SharedLink | null
  /** Ends its record, once its address is known to be closed. */
  forget: () => Promise<void>
  /** Keeps it in sight from the moment ShipStatic accepted. */
  keep: () => Promise<void>
}
const nothing = () => Promise.resolve()

type Asking = { key: string | null; patience: Patience }

/** A link no page here has a record of: by its running deletion, or as the account holds it. */
async function findElsewhere(
  ctx: Ctx,
  id: string,
  { key, patience }: Asking,
): Promise<Result<Found>> {
  const forget = () => forgetDeleting(ctx, id)
  const going = (await deletingLinks(ctx)).find((each) => each.id === id)
  if (going) return ok({ link: going, keep: nothing, forget })
  const far = key === null ? noKey() : await accountLink(ctx, key, id, patience)
  if (!far.ok) return far
  const link = far.data
  return ok({ link, keep: link ? () => keepDeleting(ctx, link) : nothing, forget })
}

/** The link by its record here, else, where the person asks for those too, from elsewhere. */
async function findLink(
  ctx: Ctx,
  { id, elsewhere }: DeleteAsk,
  asking: Asking,
): Promise<Result<Found>> {
  const link = (await linksHere(ctx)).find((each) => each.id === id)
  if (link === undefined) return elsewhere ? findElsewhere(ctx, id, asking) : notHere()
  if (!link.deletable) return onlyEnds()
  return ok({
    link,
    keep: () => markDeleting(ctx, link.projectId, id),
    forget: () => forgetLink(ctx, link.projectId, id),
  })
}

/**
 * Deletes a link. `gone` says that its address was looked at and no longer opens; until then the link
 * stays in the list as `deleting`, also after a restart, and asking again looks again. `elsewhere` also
 * takes one of the account that this computer has no record of: the App's list shows those.
 */
export async function deleteLink(ctx: Ctx, ask: DeleteAsk): Promise<Result<{ gone: boolean }>> {
  const { key } = await readAccountKey(ctx)
  const patience = oneMinute()
  const found = await findLink(ctx, ask, { key, patience })
  if (!found.ok) return found
  if (key === null) return noKey()
  const { link, keep, forget } = found.data
  const asked = await askDeletion(ctx, key, ask.id, patience)
  if (!asked.ok) return asked
  // Its deletion was accepted now or before: only a closed address ends it.
  const runs = asked.data === "accepted" || link?.deleting === true
  if (asked.data === "accepted") await keep()
  const ms = ask.several || !runs ? LOOK_MS.several : LOOK_MS.one
  const look = await lookUntilGone(ctx, `https://${ask.id}.shipstatic.com/`, ms)
  if (look === "gone") await forget()
  return look === "gone" || runs ? ok({ gone: look === "gone" }) : notHeld(look)
}
