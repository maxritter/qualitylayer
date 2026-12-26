// Makes a link through ShipStatic's SDK, always without an account: a token in the environment is
// neither read nor sent. The SDK is loaded only when somebody shares.

import type { DeploymentCreateResponse } from "@shipstatic/ship"
import { type Ctx, ok, type Result } from "../../ctx.ts"
import { SHIP_API, sharedPageUrl, shipFetch } from "./address.ts"
import { SHARE_SEND_MS } from "./limits.ts"
import { shareRefused } from "./refusal.ts"
import type { ShareLink } from "./types.ts"

const CLAIM = /^https:\/\/my\.shipstatic\.com\/claim\/[A-Za-z0-9_-]{16,128}$/

/**
 * What ShipStatic answered, by name. The address of its preview picture is left behind here: that
 * picture shows a protected page to anyone who has it.
 */
function linkOf(
  { url, expires, password, claim }: Partial<DeploymentCreateResponse>,
  asked: string | undefined,
  at: number,
): Result<ShareLink> {
  const page = typeof url === "string" ? sharedPageUrl(url) : null
  if (page === null || typeof expires !== "number" || !Number.isFinite(expires))
    return maybeOnline()
  if (asked !== undefined && password !== true) return notProtected()
  return ok({
    url: page,
    at,
    ends: expires * 1000,
    ...(asked === undefined ? {} : { password: asked }),
    ...(typeof claim === "string" && CLAIM.test(claim) ? { claim } : {}),
  })
}

const notProtected = () =>
  shareRefused(
    "refused",
    "ShipStatic made the link but did not lock it, so it is not shown. It ends by itself in a few days. Try again later.",
  )

/** What went out, for what is said when no answer came. */
type Sending = { seconds: number; created: boolean }

/** The request as it may leave: no sign-in of any kind, and no way to another address. */
function anonymous(ctx: Ctx, wait: Sending) {
  const send = shipFetch(ctx)
  return async (input: string | URL | Request, init: RequestInit = {}) => {
    const headers = new Headers(init.headers)
    headers.delete("authorization")
    const { credentials: _credentials, ...rest } = init
    wait.created ||= init.method === "POST"
    const answer = await send(String(input), { ...rest, headers, redirect: "error" })
    wait.seconds = Number(answer.headers.get("retry-after")) || 0
    return answer
  }
}

/** `in 12 minutes`; `later` when ShipStatic did not say, or said more than a day. */
function whenAgain(seconds: number): string {
  const minutes = Math.ceil(seconds / 60)
  if (minutes < 1 || minutes > 1440) return "later"
  if (minutes === 1) return "in a minute"
  return minutes < 90 ? `in ${minutes} minutes` : `in ${Math.round(minutes / 60)} hours`
}

type ShipFailure = { message: string; status?: number; isNetworkError(): boolean }

/** The page went out and nobody said what became of it. */
const maybeOnline = () =>
  shareRefused(
    "uncertain",
    "ShipStatic did not confirm the page after it was sent, so it may be online already. Trying again makes a second link; the first one ends by itself in a few days.",
  )

function refusalOf(cause: unknown, wait: Sending): Result<never> {
  const failure = cause as Partial<ShipFailure>
  if (failure.status === 429)
    return shareRefused(
      "busy",
      `ShipStatic takes no more pages from here for now. Try again ${whenAgain(wait.seconds)}.`,
    )
  const unanswered = failure.isNetworkError?.() === true
  if (wait.created && (unanswered || (failure.status ?? 500) >= 500)) return maybeOnline()
  if (unanswered)
    return shareRefused(
      "offline",
      "ShipStatic did not answer, so no link was made. Check your connection, then try again.",
    )
  return shareRefused(
    "refused",
    `ShipStatic refused the page: ${failure.message ?? "no reason given"}`,
  )
}

/** A protected page answers 401 to anyone without its password; null when nobody could tell. */
async function isLocked(ctx: Ctx, url: string): Promise<boolean | null> {
  const answer = await shipFetch(ctx)(url, {
    redirect: "manual",
    signal: AbortSignal.timeout(15_000),
  }).catch(() => null)
  await answer?.body?.cancel().catch(() => {})
  if (answer?.ok) return false
  return answer?.status === 401 ? true : null
}

/** Puts one page online. The request that creates it is sent once: asking again makes a second link. */
export async function publishPage(
  ctx: Ctx,
  html: string,
  password: string | undefined,
): Promise<Result<ShareLink>> {
  const { Ship } = await import("@shipstatic/ship")
  const wait: Sending = { seconds: 0, created: false }
  // `session` keeps the SDK from taking a token out of the environment; the request carries none.
  const ship = new Ship({
    apiUrl: SHIP_API,
    session: true,
    maxRetries: 0,
    timeout: SHARE_SEND_MS,
    fetch: anonymous(ctx, wait) as typeof fetch,
  })
  const page = new File([html], "index.html", { type: "text/html" })
  try {
    const answer = await ship.deploy([page], {
      spaDetect: false,
      pathDetect: false,
      ...(password === undefined ? {} : { password }),
    })
    const link = linkOf(answer, password, ctx.clock.now())
    if (!link.ok || password === undefined) return link
    const locked = await isLocked(ctx, link.data.url)
    if (locked === null) return ok({ ...link.data, unchecked: true })
    return locked ? link : notProtected()
  } catch (cause) {
    return refusalOf(cause, wait)
  }
}
