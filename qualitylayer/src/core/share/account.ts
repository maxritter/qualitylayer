// What the person's ShipStatic account is asked: whether it takes the key, which links of ours it
// holds, and to delete one.

import type { Deployment } from "@shipstatic/ship"
import { type Ctx, ok, type Result } from "../../ctx.ts"
import { sharedPageUrl, shipFetch } from "./address.ts"
import { linkId } from "./link.ts"
import { shareRefused } from "./refusal.ts"
import {
  failureOf,
  oneMinute,
  type Patience,
  refusalOf,
  type ShipClient,
  shipClient,
  waitedOut,
} from "./ship-client.ts"
import type { SharedLink } from "./types.ts"

/** The label every link made with a key gets, and the only links there that are QualityLayer's to touch. */
export const LINK_LABEL = "qualitylayer"

const ASK_MS = 20_000
/** More pages than anybody's links fill; a list that never ends stops here. */
const LIST_PAGES_MAX = 200

const hostOf = (id: string) => `${id}.shipstatic.com`

export async function accountAnswers(ctx: Ctx, key: string): Promise<Result<null>> {
  const client = await shipClient(ctx, key, ASK_MS)
  try {
    await client.ship.account.get()
    return ok(null)
  } catch (cause) {
    return refusalOf(cause, client, "the key could not be used")
  }
}

const isOurs = ({ labels, status }: Deployment) =>
  Array.isArray(labels) &&
  labels.includes(LINK_LABEL) &&
  (status === "success" || status === "deleting")

/** A link of ours in the account, as the list shows one this computer did not make. */
export function farLink({ url, created, expires, password, status }: Deployment): SharedLink[] {
  const page = sharedPageUrl(url)
  if (page === null) return []
  const id = linkId(page)
  return [
    {
      ...{ id, url: page, page: id, title: hostOf(id), projectId: "", projectName: "" },
      ...{ kind: "artifact", round: 1, pages: 1, at: created * 1000 },
      ends: expires === null ? null : expires * 1000,
      ...{ locked: password, deletable: true, far: true },
      ...(status === "deleting" ? { deleting: true } : {}),
    },
  ]
}

async function listPage({ ship, ...client }: ShipClient, cursor: string | null) {
  try {
    return ok(await ship.deployments.list(cursor === null ? {} : { cursor }))
  } catch (cause) {
    return refusalOf(cause, { ship, ...client }, "the links there could not be read")
  }
}

/** Every link of ours in the account, page by page. */
export async function accountLinks(ctx: Ctx, key: string): Promise<Result<SharedLink[]>> {
  const client = await shipClient(ctx, key, ASK_MS)
  const links: SharedLink[] = []
  let cursor: string | null = null
  for (let count = 0; count < LIST_PAGES_MAX; count++) {
    const page: Awaited<ReturnType<typeof listPage>> = await waitedOut(ctx, () =>
      listPage(client, cursor),
    )
    if (!page.ok) return page
    links.push(...page.data.deployments.filter(isOurs).flatMap(farLink))
    const next = page.data.cursor
    if (!next || next === cursor) break
    cursor = next
  }
  return ok(links)
}

const LOOK_MS = 15_000

/** What a page's address answers within `ms`; null when nothing did. */
export async function statusAt(ctx: Ctx, url: string, ms = LOOK_MS): Promise<number | null> {
  const answer = await shipFetch(ctx)(url, {
    redirect: "manual",
    headers: { "cache-control": "no-cache" },
    signal: AbortSignal.timeout(ms),
  }).catch(() => null)
  await answer?.body?.cancel().catch(() => {})
  return answer?.status ?? null
}

/** `opens`: it still shows a page, and a password page counts. `unclear`: nobody could tell. */
export type Look = "gone" | "opens" | "unclear"

async function lookAt(ctx: Ctx, url: string, ms: number): Promise<Look> {
  const status = await statusAt(ctx, url, ms)
  if (status === 404 || status === 410) return "gone"
  return status === 401 || (status !== null && status < 300) ? "opens" : "unclear"
}

/** Looks until the address no longer opens. No look starts after `ms` or lasts beyond it. */
export async function lookUntilGone(ctx: Ctx, url: string, ms: number): Promise<Look> {
  const until = ctx.clock.now() + ms
  let look: Look = "unclear"
  for (let left = ms; left > 0; left = until - ctx.clock.now()) {
    look = await lookAt(ctx, url, left)
    if (look === "gone" || ctx.clock.now() + 1000 >= until) return look
    await ctx.clock.sleep(1000)
  }
  return look
}

const SO = "the link still works"

/** Runs one call about one link; `null` when the account knows no such link. */
async function aboutLink<T>(client: ShipClient, ask: () => Promise<T>): Promise<Result<T | null>> {
  try {
    return ok(await ask())
  } catch (cause) {
    return failureOf(cause).status === 404 ? ok(null) : refusalOf(cause, client, SO)
  }
}

type Call = <T>(ask: () => Promise<T>) => Promise<Result<T | null>>
const calling =
  (ctx: Ctx, client: ShipClient, patience: Patience): Call =>
  (ask) =>
    waitedOut(ctx, () => aboutLink(client, ask), patience)

/**
 * A link this computer has no record of, as the account holds it; null when the account knows none. It
 * has to carry our label: the person's other websites are in the same account.
 */
export async function accountLink(
  ctx: Ctx,
  key: string,
  id: string,
  patience: Patience,
): Promise<Result<SharedLink | null>> {
  const client = await shipClient(ctx, key, ASK_MS)
  const found = await calling(ctx, client, patience)(() => client.ship.deployments.get(hostOf(id)))
  if (!found.ok || found.data === null) return found.ok ? ok(null) : found
  const [link] = found.data.labels.includes(LINK_LABEL) ? farLink(found.data) : []
  return link ? ok(link) : shareRefused("not_here", "This is not a link QualityLayer made.")
}

/**
 * Asks ShipStatic to delete a link. It accepts first and deletes after, so neither answer says that the
 * address is closed: `unknown` is an account that holds no such link. Asking again does no harm.
 */
export async function askDeletion(
  ctx: Ctx,
  key: string,
  id: string,
  patience: Patience = oneMinute(),
): Promise<Result<"accepted" | "unknown">> {
  const client = await shipClient(ctx, key, ASK_MS)
  const call = calling(ctx, client, patience)
  const accepted = await call(() => client.ship.deployments.delete(hostOf(id)))
  if (!accepted.ok) return accepted
  return ok(accepted.data === null ? "unknown" : "accepted")
}

/** Why a link the account does not hold was not deleted. */
export const notHeld = (look: Look): Result<never> =>
  look === "opens"
    ? shareRefused(
        "refused",
        `Your ShipStatic account does not hold this link, so ${SO}. It was made with another key.`,
      )
    : shareRefused("offline", `ShipStatic did not answer, so ${SO}. Try again.`)
