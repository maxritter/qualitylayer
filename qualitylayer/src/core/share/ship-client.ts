// ShipStatic's SDK as QualityLayer uses it: to one address, with the person's own key or with nothing.
// A token in the environment is neither read nor sent. The SDK is loaded only when it is needed.

import type { Ship } from "@shipstatic/ship"
import type { Ctx, Result } from "../../ctx.ts"
import { SHIP_API, shipFetch } from "./address.ts"
import { shareRefused } from "./refusal.ts"

/** What went out, for what is said when no answer came. */
export type Sending = { seconds: number; created: boolean }
export type ShipClient = { ship: Ship; sending: Sending; key: string | null }

/** The request as it may leave: no cookies, a sign-in only with the person's key, and no way to another address. */
function guarded(ctx: Ctx, key: string | null, sending: Sending) {
  const send = shipFetch(ctx)
  return async (input: string | URL | Request, init: RequestInit = {}) => {
    const headers = new Headers(init.headers)
    if (key === null) headers.delete("authorization")
    const { credentials: _credentials, ...rest } = init
    sending.created ||= init.method === "POST"
    const answer = await send(String(input), { ...rest, headers, redirect: "error" })
    sending.seconds = Number(answer.headers.get("retry-after")) || 0
    return answer
  }
}

export async function shipClient(
  ctx: Ctx,
  key: string | null,
  timeout: number,
): Promise<ShipClient> {
  const { Ship } = await import("@shipstatic/ship")
  const sending: Sending = { seconds: 0, created: false }
  const ship = new Ship({
    apiUrl: SHIP_API,
    // `session` keeps the SDK from taking a token out of the environment; the request carries none.
    ...(key === null ? { session: true } : { token: key }),
    maxRetries: 0,
    timeout,
    fetch: guarded(ctx, key, sending) as typeof fetch,
  })
  return { ship, sending, key }
}

type ShipFailure = { message: string; status?: number; isNetworkError(): boolean }
export const failureOf = (cause: unknown): Partial<ShipFailure> => cause as Partial<ShipFailure>
export const unanswered = (cause: unknown): boolean => failureOf(cause).isNetworkError?.() === true

/** `in 12 minutes`; `later` when ShipStatic did not say, or said more than a day. */
function whenAgain(seconds: number): string {
  const minutes = Math.ceil(seconds / 60)
  if (minutes < 1 || minutes > 1440) return "later"
  if (minutes === 1) return "in a minute"
  return minutes < 90 ? `in ${minutes} minutes` : `in ${Math.round(minutes / 60)} hours`
}

/** What a failed request means. `so`: what did not happen because of it. */
export function refusalOf(cause: unknown, { sending, key }: ShipClient, so: string): Result<never> {
  const { status, message = "no reason given" } = failureOf(cause)
  if (status === 429)
    return shareRefused(
      "busy",
      `ShipStatic asks to wait, so ${so}. Try again ${whenAgain(sending.seconds)}.`,
      sending.seconds,
    )
  if (status === 401 && key !== null)
    return shareRefused("key", `ShipStatic does not accept your key, so ${so}.`)
  if (unanswered(cause) || (status ?? 0) >= 500)
    return shareRefused("offline", `ShipStatic did not answer, so ${so}. Try again.`)
  const said = key === null ? message : message.replaceAll(key, "your key")
  return shareRefused("refused", `ShipStatic refused, so ${so}: ${said}`)
}

/** How long one action still waits for ShipStatic, over all its calls. */
export type Patience = { seconds: number }

export const oneMinute = (): Patience => ({ seconds: 60 })

/** Asks again while ShipStatic asks to wait, until the patience is used up. */
export async function waitedOut<T>(
  ctx: Ctx,
  ask: () => Promise<Result<T>>,
  patience: Patience = oneMinute(),
): Promise<Result<T>> {
  for (;;) {
    const answer = await ask()
    if (answer.ok || answer.error.code !== "share_refused" || answer.error.reason !== "busy")
      return answer
    const wait = Math.max(1, answer.error.retryAfter ?? 5)
    if (wait > patience.seconds) return answer
    patience.seconds -= wait
    await ctx.clock.sleep(wait * 1000)
  }
}
