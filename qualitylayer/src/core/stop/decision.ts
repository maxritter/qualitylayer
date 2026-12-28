// Which version of a stop's page a decision is about: the one on the person's screen, or, for words in
// the chat or a command, the one last put in front of them. That version is kept, whatever is drawn
// while they decide or while their decision is saved.

import type { Ctx } from "../../ctx.ts"
import type { Task } from "../task/store.ts"
import { filled, packed } from "./fill.ts"
import { stopPageName } from "./names.ts"
import { readStopPage, type StopPageFile } from "./page.ts"
import { mixedDigest, type PageStamp, unopenedDigest } from "./page-stamp.ts"
import { forgetPageCopy, type KeptCopy, keepPageCopy } from "./record.ts"
import { keepShown, lastShown, readShown, wasShown } from "./shown.ts"
import type { Stop } from "./stops.ts"

const PAGE_CHANGED =
  "The page changed while you were reading. Look at the new version, then decide."

/**
 * The version on the person's screen, null when no page was there, `unopenedVersion` of one that did not
 * open for them, `mixedVersion` of one that stood there with other words in it; undefined when they have no screen.
 */
export type SeenPage = string | null | undefined

/** `pageDigest` as a request from the App sends it. */
export const seenPageOf = (value: unknown): SeenPage =>
  typeof value === "string" || value === null ? value : undefined

const TRIES = 3

/** The page to put in front of the person, its version kept. Null while there is none to show. */
export async function showStopPage(
  ctx: Ctx,
  task: Task,
  stop: Stop,
): Promise<{ page: StopPageFile; html: string } | null> {
  for (let tried = 0; tried < TRIES; tried++) {
    const page = await readStopPage(ctx, task, stop.id)
    const html = page === null ? null : await packed(ctx, page)
    if (page === null || html === null) return null
    // Drawn again while it was read: these words belong to neither version.
    if ((await readStopPage(ctx, task, stop.id))?.digest !== page.digest) continue
    // A copy that cannot be kept holds neither the page nor a decision.
    await keepShown(ctx, task, stop.id, { digest: page.digest, html }).catch(() => undefined)
    return { page, html }
  }
  return null
}

/** The version a decision is about; `moved` says it is not the page there now, in words for the person. */
export async function decidedVersion(
  ctx: Ctx,
  task: Task,
  stop: Stop,
  seen: SeenPage,
): Promise<{ version: PageStamp | null; moved: string | null }> {
  const page = await readStopPage(ctx, task, stop.id)
  const now = page?.digest ?? null
  const unopened = typeof seen === "string" ? unopenedDigest(seen) : null
  // They read the plain document: the decision covers no page, and none drawn since.
  if (unopened !== null)
    return { version: null, moved: now === null || now === unopened ? null : PAGE_CHANGED }
  const before = seen === undefined ? await lastShown(ctx, task, stop.id) : seen
  const current =
    seen === undefined ? now === null || (await wasShown(ctx, task, stop.id, now)) : seen === now
  const file = page?.file ?? `artifacts/${stopPageName(stop.id)}.html`
  // What they read was no version of the page: it is the one they started from, and they look again.
  const mixed = typeof seen === "string" ? mixedDigest(seen) : null
  if (mixed !== null) return { version: { file, digest: mixed }, moved: PAGE_CHANGED }
  // From here on it counts as shown: a refusal names it, and an accepted decision needs its copy.
  if (page !== null && (current || seen === undefined)) await showStopPage(ctx, task, stop)
  const digest = current ? now : before
  // Without a screen the words name the file: the agent puts the new version in front of the person.
  const moved = seen === undefined ? `${PAGE_CHANGED} It is \`${file}\`.` : PAGE_CHANGED
  return { version: digest === null ? null : { file, digest }, moved: current ? null : moved }
}

/** Keep the version the person decided on, as they read it. Never fails their decision. */
export async function keepDecidedPage(
  ctx: Ctx,
  task: Task,
  stop: Stop,
  decided: { copy: KeptCopy; version: PageStamp | null },
): Promise<void> {
  const { copy, version } = decided
  try {
    if (version === null) return await forgetPageCopy(ctx, task, stop.id, copy)
    const now = await readStopPage(ctx, task, stop.id)
    if (now?.digest === version.digest) await showStopPage(ctx, task, stop)
    const shown = await readShown(ctx, task, stop.id, version.digest)
    const html = shown === null ? null : await filled(ctx, task, stop, shown).catch(() => null)
    await keepPageCopy(ctx, task, stop.id, { copy, ...version, html })
  } catch {
    // The decision names the version it covers; only the copy to compare with is missing.
  }
}
