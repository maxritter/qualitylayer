// Makes a link through ShipStatic's SDK: without an account, or in the person's own with their key.
// Only with a key can it have an end the person chose, or none, and be deleted later.

import type { DeploymentCreateResponse } from "@shipstatic/ship"
import { type Ctx, ok, type Result } from "../../ctx.ts"
import { askDeletion, farLink, LINK_LABEL, lookUntilGone, statusAt } from "./account.ts"
import { sharedPageUrl } from "./address.ts"
import { SHARE_SEND_MS } from "./limits.ts"
import { linkId } from "./link.ts"
import { forgetDeleting, keepDeleting } from "./pending-links.ts"
import { shareRefused } from "./refusal.ts"
import { failureOf, refusalOf, type ShipClient, shipClient, unanswered } from "./ship-client.ts"
import type { ShareLink } from "./types.ts"

const CLAIM = /^https:\/\/my\.shipstatic\.com\/claim\/[A-Za-z0-9_-]{16,128}$/

/** `key`: the person's own; `days`: how long the link works, null for no end. Both or neither. */
export type LinkWish = { password?: string; account?: { key: string; days: number | null } }

const isEnd = (value: unknown, keyed: boolean): value is number | null =>
  (keyed && value === null) || (typeof value === "number" && Number.isFinite(value))

/**
 * What ShipStatic answered, by name. The address of its preview picture is left behind here: that
 * picture shows a protected page to anyone who has it.
 */
function linkOf(
  { url, expires, claim }: Partial<DeploymentCreateResponse>,
  { password, account }: LinkWish,
  at: number,
): Result<ShareLink> {
  const page = typeof url === "string" ? sharedPageUrl(url) : null
  const keyed = account !== undefined
  if (page === null || !isEnd(expires, keyed)) return maybeOnline(keyed)
  return ok({
    url: page,
    at,
    ends: expires === null ? null : expires * 1000,
    ...(password === undefined ? {} : { password }),
    ...(keyed ? { deletable: true } : {}),
    ...(typeof claim === "string" && CLAIM.test(claim) ? { claim } : {}),
  })
}

/** How long a page that has to go again is looked at. */
const TAKEN_DOWN_MS = 5000

/** Takes a page down again and says how far that came; a deletion that goes on stays in the list. */
async function takenDown(ctx: Ctx, key: string, made: DeploymentCreateResponse): Promise<string> {
  const id = linkId(made.url)
  const asked = await askDeletion(ctx, key, id)
  if (!asked.ok || asked.data === "unknown")
    return "it is not shown here. Delete it in the list of all links."
  for (const link of farLink(made)) await keepDeleting(ctx, link)
  if ((await lookUntilGone(ctx, made.url, TAKEN_DOWN_MS)) !== "gone")
    return "it is being deleted again. It may still open for a few minutes."
  await forgetDeleting(ctx, id)
  return "it was deleted again."
}

/** An open page the person wanted locked is not shown to them, and taken down where that is possible. */
async function notProtected(
  ctx: Ctx,
  made: DeploymentCreateResponse,
  key?: string,
): Promise<Result<never>> {
  const what = key
    ? await takenDown(ctx, key, made)
    : "it is not shown. It ends by itself in a few days."
  return shareRefused(
    "refused",
    `ShipStatic made the link but did not lock it, so ${what} Try again later.`,
  )
}

/** The page went out and nobody said what became of it. */
const maybeOnline = (keyed: boolean) =>
  shareRefused(
    "uncertain",
    `ShipStatic did not confirm the page after it was sent, so it may be online already. Trying again makes a second link; the first one ${keyed ? "is then in your ShipStatic account, and in the list of all links" : "ends by itself in a few days"}.`,
  )

function notMade(cause: unknown, client: ShipClient): Result<never> {
  const { status = 500 } = failureOf(cause)
  if (client.sending.created && (unanswered(cause) || status >= 500))
    return maybeOnline(client.key !== null)
  return refusalOf(cause, client, "no link was made")
}

const DAY = 86_400

/** Puts one page online. The request that creates it is sent once: asking again makes a second link. */
export async function publishPage(
  ctx: Ctx,
  html: string,
  wish: LinkWish,
): Promise<Result<ShareLink>> {
  const { password, account } = wish
  const client = await shipClient(ctx, account?.key ?? null, SHARE_SEND_MS)
  const page = new File([html], "index.html", { type: "text/html" })
  try {
    const answer = await client.ship.deploy([page], {
      spaDetect: false,
      pathDetect: false,
      ...(password === undefined ? {} : { password }),
      ...(account ? { labels: [LINK_LABEL] } : {}),
      ...(account?.days ? { ttl: account.days * DAY } : {}),
    })
    const link = linkOf(answer, wish, ctx.clock.now())
    if (!link.ok || password === undefined) return link
    const locked = answer.password === true ? await isLocked(ctx, link.data.url) : false
    if (locked === null) return ok({ ...link.data, unchecked: true })
    return locked ? link : notProtected(ctx, { ...answer, url: link.data.url }, account?.key)
  } catch (cause) {
    return notMade(cause, client)
  }
}

/** A protected page answers 401 to anyone without its password; null when nobody could tell. */
async function isLocked(ctx: Ctx, url: string): Promise<boolean | null> {
  const status = await statusAt(ctx, url)
  if (status === 401) return true
  return status !== null && status < 300 ? false : null
}
