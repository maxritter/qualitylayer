// Cancel in Edit: each window that edits a page keeps what stood there before its first change, and brings
// exactly that back, or says why it cannot. It never writes over what somebody else wrote.

import { join } from "node:path"
import { ok, type Result } from "../../ctx.ts"
import { writeOriginal } from "./canvas-original.ts"
import {
  forgetSinceOpened,
  noteOpened,
  openedAt,
  openedOf,
  type SavedCanvas,
} from "./canvas-steps.ts"
import { type OpenCanvas, writeCanvas } from "./canvas-store.ts"
import { type PageChange, pageChanges } from "./page-changes.ts"
import { type ArtifactSource, boundedRead, safeArtifactPath, sourceRevision } from "./workspace.ts"
import { historyDir, keptText } from "./workspace-history.ts"

type Page = Pick<OpenCanvas, "ctx" | "home" | "file">

/** Beside the history and outside its limits: the text Cancel brings back, however long Edit stays open. */
async function openingPath({ ctx, home, file }: Page, session: string) {
  const path = join(historyDir(ctx, home), `opened-${sourceRevision(`${file}\n${session}`)}.html`)
  await safeArtifactPath(ctx, ctx.home, path)
  return path
}

async function keepOpening(canvas: OpenCanvas, session: string, html: string) {
  const path = await openingPath(canvas, session)
  await canvas.ctx.fs.mkdir(historyDir(canvas.ctx, canvas.home))
  await canvas.ctx.fs.atomicWrite(path, html)
}

async function openingText(page: Page, session: string, revision: string) {
  const html = await boundedRead(page.ctx, await openingPath(page, session)).catch(() => undefined)
  return html !== undefined && sourceRevision(html) === revision ? html : undefined
}

async function dropOpening(page: Page, session: string) {
  await page.ctx.fs.remove(await openingPath(page, session)).catch(() => undefined)
}

/** The first change of a time of editing keeps the page as it stands; says whether this is the first. */
export async function beginEditing(
  canvas: OpenCanvas,
  session: string | null,
  to: string,
): Promise<boolean> {
  if (session === null) return false
  const { begins, gone } = noteOpened(canvas.saved, session, canvas.source.revision, to)
  if (begins) await keepOpening(canvas, session, canvas.source.html)
  for (const each of gone) await dropOpening(canvas, each)
  return begins
}

/** A version's text: one that stood at the opening of an Edit outlives the history's limits. */
async function textAt(canvas: OpenCanvas, source: ArtifactSource, revision: string) {
  if (revision === source.revision) return source.html
  for (const { session, revision: stood } of openedOf(canvas.saved)) {
    const html = stood === revision ? await openingText(canvas, session, revision) : undefined
    if (html !== undefined) return html
  }
  return keptText(canvas.ctx, canvas.home, canvas.file, revision)
}

async function changesOf(
  canvas: OpenCanvas,
  source: ArtifactSource,
  hand: SavedCanvas["hand"] = [],
): Promise<PageChange[]> {
  const changes: PageChange[] = []
  for (const { from, to } of hand) {
    const [before, after] = [await textAt(canvas, source, from), await textAt(canvas, source, to)]
    if (before !== undefined && after !== undefined) changes.push(...pageChanges(before, after))
  }
  return changes
}

/** What stood there before this window's first change, or why Cancel cannot bring it back. */
async function ownOpening(canvas: OpenCanvas, now: string, session: string | null) {
  const opened = session === null ? "gone" : openedAt(canvas.saved, session, now)
  if (typeof opened === "string") return opened
  const html = await openingText(canvas, opened.session, opened.revision)
  return html === undefined ? "gone" : { opened, html }
}

/** What its agent has not heard of, and how much of it Cancel leaves: all that this window did not do. */
export async function untold(
  canvas: OpenCanvas,
  source: ArtifactSource,
  session: string | null,
): Promise<{ changes: PageChange[]; before: number }> {
  const own = await ownOpening(canvas, source.revision, session)
  if (typeof own === "string") {
    const changes = await changesOf(canvas, source, canvas.saved.hand)
    return { changes, before: changes.length }
  }
  const older = await changesOf(canvas, source, own.opened.hand)
  return { changes: [...older, ...pageChanges(own.html, source.html)], before: older.length }
}

/**
 * Its agent heard of everything up to this version, which may be some time ago: a message can wait. What
 * was changed since is still to be told. False where nothing was new to it.
 */
export async function endTold(canvas: OpenCanvas, revision: unknown, session: string | null) {
  const { saved, source } = canvas
  const { hand = [] } = saved
  const last = hand.findLastIndex(({ to }) => to === revision)
  const heard = source.revision === revision ? hand : hand.slice(0, last + 1)
  if (heard.length === 0) return false
  const isNew = ({ from, to }: (typeof hand)[number]) =>
    !heard.some((piece) => piece.from === from && piece.to === to)
  saved.hand = hand.filter(isNew)
  saved.opened = openedOf(saved)
    .filter((each) => each.session !== session)
    .map((each) => ({ ...each, hand: each.hand?.filter(isNew) }))
  await writeCanvas(canvas)
  if (session !== null) await dropOpening(canvas, session)
  return true
}

const CHANGED = "The page changed meanwhile. Your latest edits stay on it."
const GONE = "The page from before could not be brought back. Your latest edits stay on it."

/** Cancel: the page and its Undo as they were when Edit was opened, whatever was changed in between. */
export async function backToOpening(
  canvas: OpenCanvas,
  session: string | null,
): Promise<Result<ArtifactSource>> {
  const { saved, source } = canvas
  const own = await ownOpening(canvas, source.revision, session)
  if (typeof own === "string") throw Error(own === "changed" ? CHANGED : GONE)
  const { opened, html } = own
  forgetSinceOpened(saved, opened)
  if (opened.revision === source.revision) await writeCanvas(canvas)
  else {
    const written = await writeOriginal(canvas, html, false)
    if (!written.ok) return written
  }
  await dropOpening(canvas, opened.session)
  return ok({ ...source, html, revision: opened.revision })
}
