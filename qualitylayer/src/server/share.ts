// Share: one page becomes a link. ShipStatic makes it, without an account or in the person's own;
// its password and the address that keeps it stay on this computer.

import { join } from "node:path"
import { WorkflowStateBusy } from "../core/lock-busy.ts"
import { projectRuntimeDir } from "../core/paths.ts"
import { noKey, readAccountKey } from "../core/share/account-key.ts"
import { sha256 } from "../core/share/digest.ts"
import { onForeignPage } from "../core/share/foreign.ts"
import { contentsOf } from "../core/share/gather.ts"
import { keyWarning, packedTexts, withoutKeys } from "../core/share/keys.ts"
import { linkId } from "../core/share/link.ts"
import { checkPassword } from "../core/share/password.ts"
import { type LinkWish, publishPage } from "../core/share/publish.ts"
import { type KeptLink, shownLink } from "../core/share/record-links.ts"
import {
  type SharedPage,
  saveSharedLink,
  saveSharedPage,
  sharedPage,
} from "../core/share/records.ts"
import { shareRefused } from "../core/share/refusal.ts"
import type { Lineage, ShareLink, ShareState } from "../core/share/types.ts"
import { type Ctx, ok, type Result } from "../ctx.ts"
import {
  type Build,
  buildSharedFile,
  buildSharePage,
  currentVersion,
  digestAs,
  type SavedPage,
  type ShareChoice,
  type SharedVersion,
  type SharePage,
  type ShareTarget,
} from "./share-page.ts"

/** How long the person's word for a build holds. */
const ASKED_MS = 60 * 60 * 1000
const ASKED = /^([0-9a-z]{1,12})\.([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\.[0-9a-f]{64}$/

/** The build an earlier refusal asked about. */
function askedBuild(ctx: Ctx, confirm: string | undefined): Build | undefined {
  const [, time = "", id = ""] = ASKED.exec(confirm ?? "") ?? []
  const [at, now] = [Number.parseInt(time, 36), ctx.clock.now()]
  return at <= now && at > now - ASKED_MS ? { at, id } : undefined
}

/** Refuses a finished page that holds a likely key, unless the person said so of these very bytes. */
async function checked(
  { gathered, lineage, at }: SharedVersion,
  { drawn, html }: SharePage,
  confirm: string | undefined,
): Promise<Result<null>> {
  const found = await onForeignPage("keys", [
    ...packedTexts(gathered),
    { place: "page", text: drawn },
  ])
  if (!found.ok) return found
  return withoutKeys(found.data, {
    asks: [at.toString(36), lineage.id, sha256(html)].join("."),
    confirm,
  })
}

/** What the card says of a likely key; sharing itself looks again, and is refused where nobody can. */
async function warningOf({ gathered }: SharedVersion): Promise<string | undefined> {
  const found = await onForeignPage("keys", packedTexts(gathered))
  return found.ok ? keyWarning(found.data) : found.error.message
}

function stateOf(
  { gathered, lineage, stale }: SharedVersion,
  { page: kept, key }: { page: SharedPage | undefined; key: boolean },
  warning: string | undefined,
): ShareState {
  const links = kept?.links ?? []
  const [link = null, ...earlier] = links.filter(({ deleting }) => !deleting)
  const going = links.filter(({ deleting }) => deleting).map(({ url }) => linkId(url))
  return {
    kind: gathered.kind,
    link: link && shownLink(link),
    earlier: earlier.length,
    ...(going.length > 0 ? { deleting: going } : {}),
    key,
    changed: link !== null && link.holds !== digestAs(gathered, link),
    round: lineage.round,
    contents: contentsOf(
      gathered,
      gathered.readable.length > 0 ? gathered.readable.map(({ title }) => title) : [gathered.title],
    ),
    comments: gathered.comments,
    commentsMark: markOf(gathered),
    staleComments: stale,
    ...(gathered.stays ? { omitted: gathered.stays } : {}),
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
  const [page, { key }] = await Promise.all([
    sharedPage(ctx, target.repoId, target.page),
    readAccountKey(ctx),
  ])
  const warning = await warningOf(version.data)
  return ok(stateOf(version.data, { page, key: key !== null }, warning))
}

/** Someone else's page stays theirs. The comments that came with it are settled by a version of one's own. */
function receivedStill(before: SharedPage | undefined, { revision }: Lineage) {
  if (before?.received === undefined) return {}
  return {
    received: {
      ...before.received,
      comments: before.lineage.revision === revision ? before.received.comments : [],
    },
    ...(before.from ? { from: before.from } : {}),
  }
}

const UNCHECKED =
  "ShipStatic says the page is locked, but it did not answer when QualityLayer looked. Open the link yourself before you send it."

/** How long a link made with a key works when nothing else was asked. */
const DAYS = 7
const DAYS_MAX = 365

/** What an earlier refusal named, once the person said that no real key is in it. */
export type Confirmed = { confirm?: string }

/** `commentsMark`: the comments the person was shown, as `ShareState` named them. */
type Seen = { commentsMark?: string }

const markOf = ({ comments }: Pick<SharedVersion["gathered"], "comments">): string =>
  sha256(JSON.stringify(comments))

/** Refuses comments nobody was shown. One that keeps them here has nothing to look at. */
const asShown = ({ gathered }: SharedVersion, asked: ShareChoice & Seen): Result<null> =>
  asked.comments === false || (asked.commentsMark ?? markOf(gathered)) === markOf(gathered)
    ? ok(null)
    : shareRefused(
        "comments_changed",
        "Nothing left this computer. The open comments changed since you looked. Check them, then share again.",
      )

/** The page as it is now, as the build an earlier refusal asked about, with the comments that were shown. */
async function versionShown(
  ctx: Ctx,
  target: ShareTarget,
  asked: ShareChoice & Confirmed & Seen,
): Promise<Result<SharedVersion>> {
  const build = askedBuild(ctx, asked.confirm)
  const version = await currentVersion(ctx, target, { ...asked, build })
  if (!version.ok) return version
  const seen = asShown(version.data, asked)
  return seen.ok ? version : seen
}

/** `days`: how long the link works, null for no end. Only with the person's key. */
export type ShareAsk = ShareChoice & Confirmed & Seen & { password?: string; days?: number | null }

const goodDays = (days: number | null): boolean =>
  days === null || (Number.isInteger(days) && days >= 1 && days <= DAYS_MAX)

/** What the link is asked to be, or why it cannot be that. */
async function wishOf(ctx: Ctx, { password, days }: ShareAsk): Promise<Result<LinkWish>> {
  const checked = password === undefined ? ok(undefined) : checkPassword(password)
  if (!checked.ok) return checked
  const lock = checked.data === undefined ? {} : { password: checked.data }
  const { key } = await readAccountKey(ctx)
  if (key === null) return days === undefined ? ok(lock) : noKey()
  if (!goodDays(days ?? null))
    return shareRefused("refused", `A link works for 1 to ${DAYS_MAX} days, or without an end.`)
  return ok({ ...lock, account: { key, days: days === undefined ? DAYS : days } })
}

/** Longer than one link takes to make, a slow upload included. */
const TURN_MS = 135_000

/**
 * One share of a page after the other, over windows and commands. Each version is made from the one
 * before it: two made at the same time would start two histories of the same page.
 */
async function inTurn<T>(
  ctx: Ctx,
  { repoId, page }: ShareTarget,
  share: () => Promise<Result<T>>,
): Promise<Result<T>> {
  const folder = projectRuntimeDir(ctx, repoId)
  await ctx.fs.mkdir(folder)
  const lock = join(folder, `sharing-${sha256(page).slice(0, 16)}.lock`)
  let began = false
  const run = () => {
    began = true
    return share()
  }
  return ctx.fs
    .withLock(lock, run, { waitMs: TURN_MS, label: "another share of this page" })
    .catch((cause: unknown) => {
      if (began || !(cause instanceof WorkflowStateBusy)) throw cause
      return shareRefused("busy", "This page is being shared already. Try again in a minute.")
    })
}

/** Makes a link to the page as it is now. An earlier link stays as it is. */
export const sharePage = (
  ctx: Ctx,
  target: ShareTarget,
  asked: ShareAsk,
): Promise<Result<ShareState & { link: ShareLink }>> =>
  inTurn(ctx, target, () => shareNow(ctx, target, asked))

/** The page as it would leave: built, and without a likely key nobody confirmed. */
async function readyPage(
  ctx: Ctx,
  target: ShareTarget,
  asked: ShareAsk,
): Promise<Result<{ version: SharedVersion; page: SharePage }>> {
  const version = await versionShown(ctx, target, asked)
  if (!version.ok) return version
  const page = await buildSharePage(ctx, target, version.data)
  if (!page.ok) return page
  const clear = await checked(version.data, page.data, asked.confirm)
  return clear.ok ? ok({ version: version.data, page: page.data }) : clear
}

async function shareNow(
  ctx: Ctx,
  target: ShareTarget,
  asked: ShareAsk,
): Promise<Result<ShareState & { link: ShareLink }>> {
  const wish = await wishOf(ctx, asked)
  if (!wish.ok) return wish
  const from = (await sharedPage(ctx, target.repoId, target.page))?.lineage.revision
  const ready = await readyPage(ctx, target, asked)
  if (!ready.ok) return ready
  const { version, page } = ready.data
  const { gathered, lineage, content } = version
  const made = await publishPage(ctx, page.html, wish.data)
  if (!made.ok) return made
  const link: KeptLink = {
    ...made.data,
    ...(asked.comments === false ? { comments: false } : {}),
    ...{ holds: content, kind: gathered.kind, round: lineage.round },
    pages: page.pages.length,
  }
  const before = await sharedPage(ctx, target.repoId, target.page)
  await saveSharedLink(
    ctx,
    target.repoId,
    {
      page: target.page,
      ...{ title: gathered.title, at: ctx.clock.now(), lineage, content },
      ...receivedStill(before, lineage),
    },
    { link, from },
  )
  const notes = [page.warning, made.data.unchecked ? UNCHECKED : undefined].filter(Boolean)
  // Read again: comments that stayed here are still counted for the next link.
  const now = asked.comments === false ? await currentVersion(ctx, target) : ok(version)
  const saved = await sharedPage(ctx, target.repoId, target.page)
  const shown = now.ok ? now.data : version
  const known = { page: saved, key: wish.data.account !== undefined }
  return ok({
    ...stateOf(shown, known, await warningOf(shown)),
    ...(notes.length > 0 ? { note: notes.join(" ") } : {}),
    link: shownLink(link),
  })
}

/** `asks`: a likely key stops it, as it stops a link. */
export type FileAsk = ShareChoice & Confirmed & Seen & { asks?: boolean }

/** The exported HTML file; the version it carries for opening it again is remembered. */
export const sharedFile = (
  ctx: Ctx,
  target: ShareTarget,
  choice: FileAsk = {},
): Promise<Result<SavedPage>> => inTurn(ctx, target, () => fileNow(ctx, target, choice))

async function fileNow(ctx: Ctx, target: ShareTarget, choice: FileAsk): Promise<Result<SavedPage>> {
  const version = await versionShown(ctx, target, choice)
  if (!version.ok) return version
  const page = await buildSharedFile(ctx, target, version.data)
  if (!page.ok) return page
  const clear = choice.asks ? await checked(version.data, page.data, choice.confirm) : ok(null)
  if (!clear.ok) return clear
  if (!page.data.source) return page
  const { content, lineage } = version.data
  const before = await sharedPage(ctx, target.repoId, target.page)
  if (before?.content !== content)
    await saveSharedPage(ctx, target.repoId, {
      page: target.page,
      title: version.data.gathered.title,
      at: ctx.clock.now(),
      lineage,
      content,
      ...receivedStill(before, lineage),
    })
  return page
}
