// Links no page here has a record of, while ShipStatic deletes them: those of another computer, and
// one that was taken down at once. The account forgets a link before its address is closed, so until
// that was seen they are remembered here, in one owner-only file.

import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { sharedPageUrl } from "./link.ts"
import { stillWorks } from "./link-list.ts"
import type { SharedLink } from "./types.ts"

const fileOf = (ctx: Ctx) => join(ctx.home, "shipstatic-deleting.json")

const isPending = (value: unknown): value is SharedLink => {
  const link = value as Partial<SharedLink> | null
  return (
    typeof link?.id === "string" &&
    sharedPageUrl(link.url ?? "") === link.url &&
    typeof link.at === "number" &&
    (link.ends === null || typeof link.ends === "number")
  )
}

export async function deletingLinks(ctx: Ctx): Promise<SharedLink[]> {
  const path = fileOf(ctx)
  if (!(await ctx.fs.exists(path))) return []
  const saved = await ctx.fs
    .readFile(path)
    .then((text) => (JSON.parse(text) as { links?: unknown }).links)
    .catch(() => null)
  const now = ctx.clock.now()
  return Array.isArray(saved) ? saved.filter(isPending).filter((link) => stillWorks(link, now)) : []
}

async function change(ctx: Ctx, edit: (links: SharedLink[]) => SharedLink[]): Promise<void> {
  const path = fileOf(ctx)
  await ctx.fs.mkdir(ctx.home)
  await ctx.fs.withLock(`${path}.lock`, async () => {
    const links = edit(await deletingLinks(ctx))
    if (links.length === 0) return ctx.fs.remove(path)
    await ctx.fs.atomicWrite(path, `${JSON.stringify({ v: 1, links })}\n`, { mode: 0o600 })
  })
}

export const keepDeleting = (ctx: Ctx, link: SharedLink): Promise<void> =>
  change(ctx, (links) => [
    ...links.filter(({ id }) => id !== link.id),
    { ...link, far: true, deleting: true },
  ])

export const forgetDeleting = (ctx: Ctx, id: string): Promise<void> =>
  change(ctx, (links) => links.filter((link) => link.id !== id))
