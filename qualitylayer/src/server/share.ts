// Share: one page becomes a link. The link is made by ShipStatic without an account; its password
// and the address that keeps it stay on this computer.

import { FILE_GROUPS, textOf } from "../core/share/bundle.ts"
import { contentsOf, type Gathered } from "../core/share/gather.ts"
import { keyWarning } from "../core/share/keys.ts"
import { checkPassword } from "../core/share/password.ts"
import { isTextFile } from "../core/share/paths.ts"
import { publishPage } from "../core/share/publish.ts"
import { type SharedPage, saveSharedPage, sharedPage } from "../core/share/records.ts"
import type { Lineage, ShareLink, ShareState } from "../core/share/types.ts"
import { type Ctx, ok, type Result } from "../ctx.ts"
import {
  buildSharedFile,
  buildSharePage,
  currentVersion,
  digestAs,
  type SavedPage,
  type ShareChoice,
  type SharedVersion,
  type ShareTarget,
} from "./share-page.ts"

/** Every text that would leave, by the name a person knows it under. */
function keyIn({ readable, comments, ...bundle }: Gathered): string | undefined {
  const files = FILE_GROUPS.flatMap((group) => bundle[group])
    .filter(({ path }) => isTextFile(path))
    .map((file) => ({ name: file.path, text: textOf(file) }))
  const words = comments.map(({ remark, quote }) => ({
    name: "a comment",
    text: `${remark}\n${quote ?? ""}`,
  }))
  return keyWarning([...files, ...words])
}

function stateOf(
  ctx: Ctx,
  { gathered, lineage }: SharedVersion,
  kept: SharedPage | undefined,
): ShareState {
  const link = kept?.link && kept.link.ends > ctx.clock.now() ? kept.link : null
  const warning = keyIn(gathered)
  return {
    kind: gathered.kind,
    link,
    changed: link !== null && kept?.linked !== digestAs(gathered, link),
    round: lineage.round,
    contents: contentsOf(
      gathered,
      gathered.readable.length > 0 ? gathered.readable.map(({ title }) => title) : [gathered.title],
    ),
    ...(warning ? { warning } : {}),
    ...(kept?.received ? { received: kept.received } : {}),
  }
}

/** The share of a page as it stands; reads only. */
export async function shareState(
  ctx: Ctx,
  target: ShareTarget,
  choice: ShareChoice = {},
): Promise<Result<ShareState>> {
  const version = await currentVersion(ctx, target, choice)
  if (!version.ok) return version
  return ok(stateOf(ctx, version.data, await sharedPage(ctx, target.repoId, target.page)))
}

/** Someone else's page stays theirs. The comments that came with it are settled by a version of one's own. */
function receivedStill(before: SharedPage | undefined, { revision }: Lineage) {
  if (before?.received === undefined) return {}
  const { at, comments } = before.received
  return {
    received: { at, comments: before.lineage.revision === revision ? comments : [] },
    ...(before.from ? { from: before.from } : {}),
  }
}

const UNCHECKED =
  "ShipStatic says the page is locked, but it did not answer when QualityLayer looked. Open the link yourself before you send it."

/** Makes a link to the page as it is now. An earlier link stays as it is until it ends. */
export async function sharePage(
  ctx: Ctx,
  target: ShareTarget,
  asked: ShareChoice & { password?: string },
): Promise<Result<ShareState & { link: ShareLink }>> {
  const password = asked.password === undefined ? ok(undefined) : checkPassword(asked.password)
  if (!password.ok) return password
  const version = await currentVersion(ctx, target, asked)
  if (!version.ok) return version
  const page = await buildSharePage(ctx, target, version.data)
  if (!page.ok) return page
  const link = await publishPage(ctx, page.data.html, password.data)
  if (!link.ok) return link
  const before = await sharedPage(ctx, target.repoId, target.page)
  const kept: SharedPage & { link: ShareLink } = {
    page: target.page,
    title: version.data.gathered.title,
    at: ctx.clock.now(),
    lineage: version.data.lineage,
    content: version.data.content,
    link: { ...link.data, ...(asked.comments === false ? { comments: false } : {}) },
    linked: version.data.content,
    ...receivedStill(before, version.data.lineage),
  }
  await saveSharedPage(ctx, target.repoId, kept)
  const notes = [page.data.warning, link.data.unchecked ? UNCHECKED : undefined].filter(Boolean)
  // Read again: comments that stayed here are still counted for the next link.
  const now = asked.comments === false ? await currentVersion(ctx, target) : version
  return ok({
    ...stateOf(ctx, now.ok ? now.data : version.data, kept),
    ...(notes.length > 0 ? { note: notes.join(" ") } : {}),
    link: kept.link,
  })
}

/** The exported HTML file; the version it carries for opening it again is remembered. */
export async function sharedFile(
  ctx: Ctx,
  target: ShareTarget,
  choice: ShareChoice = {},
): Promise<Result<SavedPage>> {
  const version = await currentVersion(ctx, target, choice)
  if (!version.ok) return version
  const page = await buildSharedFile(ctx, target, version.data)
  if (!page.ok || !page.data.source) return page
  const { content, lineage } = version.data
  const before = await sharedPage(ctx, target.repoId, target.page)
  if (before?.content !== content)
    await saveSharedPage(ctx, target.repoId, {
      ...(before?.link ? { link: before.link } : {}),
      ...(before?.linked ? { linked: before.linked } : {}),
      page: target.page,
      title: version.data.gathered.title,
      at: ctx.clock.now(),
      lineage,
      content,
      ...receivedStill(before, lineage),
    })
  return page
}
