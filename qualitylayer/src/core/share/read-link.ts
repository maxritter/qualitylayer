// Reads the page behind a link: one address, no way off it, one deadline for everything and a count
// of the bytes as they arrive.

import { type Ctx, ok, type Result } from "../../ctx.ts"
import { sharedPageUrl, shipFetch } from "./address.ts"
import { SHARE_PAGE_MAX_BYTES, SHARE_PASSWORD_MAX, SHARE_READ_MS } from "./limits.ts"
import { shareRefused } from "./refusal.ts"

const tooLarge = () => shareRefused("too_large", "This page is larger than QualityLayer opens.")
const offline = () =>
  shareRefused("offline", "The page could not be reached. Check your connection, then try again.")
const drop = (answer: Response) => answer.body?.cancel().catch(() => {})

/** The page's text, up to the limit; null when there is more. */
async function textWithin(answer: Response): Promise<string | null> {
  if (Number(answer.headers.get("content-length") ?? 0) > SHARE_PAGE_MAX_BYTES) {
    await drop(answer)
    return null
  }
  const chunks: Uint8Array[] = []
  let size = 0
  for await (const chunk of answer.body ?? []) {
    size += chunk.length
    if (size > SHARE_PAGE_MAX_BYTES) return null
    chunks.push(chunk)
  }
  return Buffer.concat(chunks).toString("utf8")
}

/** What an answer that is not the page means. */
function refusalFor(status: number): Result<never> {
  if (status === 404 || status === 410)
    return shareRefused("ended", "This link has ended or was taken down. Ask for a new one.")
  if (status === 429)
    return shareRefused("busy", "ShipStatic asks to wait a moment. Try again shortly.")
  if (status >= 300 && status < 400)
    return shareRefused("refused", "This link leads to another address, so it was not opened.")
  return shareRefused("offline", `ShipStatic answered ${status}. Try again shortly.`)
}

type Visit = (init?: RequestInit) => Promise<Response>

/** Gives the password as the page's own form does; the answer's cookie opens the page. */
async function unlock(visit: Visit, url: string, password: string): Promise<Result<string>> {
  const answer = await visit({
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ password }).toString(),
  })
  await drop(answer)
  if (answer.status === 401) return shareRefused("wrong_password", "That is not the password.")
  if (answer.status !== 303) return refusalFor(answer.status)
  const next = new URL(answer.headers.get("location") ?? url, url)
  if (next.origin !== new URL(url).origin) return refusalFor(303)
  const cookies = answer.headers.getSetCookie().map((cookie) => cookie.split(";")[0]?.trim() ?? "")
  return ok(cookies.filter((cookie) => /^[\w-]+=[\w.~+/=%-]+$/.test(cookie)).join("; "))
}

async function readPage(visit: Visit, url: string, password?: string): Promise<Result<string>> {
  let answer = await visit()
  if (answer.status === 401) {
    await drop(answer)
    if (!password) return shareRefused("password", "This page asks for a password.")
    const cookie = await unlock(visit, url, password)
    if (!cookie.ok) return cookie
    answer = await visit({ headers: { cookie: cookie.data } })
  }
  if (answer.status !== 200) {
    await drop(answer)
    return refusalFor(answer.status)
  }
  const html = await textWithin(answer)
  return html === null ? tooLarge() : ok(html)
}

/** The page a link shows, as text nobody has checked yet. */
export async function readLink(
  ctx: Ctx,
  pasted: string,
  password?: string,
): Promise<Result<string>> {
  const url = sharedPageUrl(pasted)
  if (url === null)
    return shareRefused(
      "not_a_link",
      "This is not a ShipStatic link. Save the page and choose the file instead.",
    )
  const deadline = AbortSignal.timeout(SHARE_READ_MS)
  const send = shipFetch(ctx)
  const visit: Visit = (init) => send(url, { ...init, redirect: "manual", signal: deadline })
  return readPage(visit, url, password?.trim().slice(0, SHARE_PASSWORD_MAX) || undefined).catch(
    offline,
  )
}
