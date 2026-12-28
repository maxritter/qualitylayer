// The routes of Settings, Sharing: the person's ShipStatic key and the list of all links.

import { removeAccountKey, saveAccountKey, testAccountKey } from "../core/share/account-key.ts"
import { isLinkShow } from "../core/share/link-list.ts"
import { type Ctx, err, ok, type Result } from "../ctx.ts"
import { body } from "./http-result.ts"
import {
  changedLinks,
  deleteLink,
  idIn,
  keyState,
  type LinkQuery,
  linkPassword,
  linksElsewhere,
  listLinks,
} from "./share-links.ts"

type Call = { ctx: Ctx; request: Request; url: URL }
type Route = (call: Call) => Promise<Result<unknown>>

const bad = (message: string): Result<never> => err({ code: "bad_args", message })

const SIZE_MAX = 100
const CHANGED_MAX = 20
const KEY_MAX = 400

/** A whole number from 0 on; `undefined` when it was not given, null when it is something else. */
function numberIn(url: URL, name: string): number | undefined | null {
  const given = url.searchParams.get(name)
  if (given === null) return undefined
  return /^\d{1,6}$/.test(given) ? Number(given) : null
}

function queryOf(url: URL): LinkQuery | null {
  const show = url.searchParams.get("show") ?? "all"
  const [page, size] = [numberIn(url, "page"), numberIn(url, "size")]
  if (!isLinkShow(show) || page === null || size === null) return null
  return {
    show,
    elsewhere: true,
    query: (url.searchParams.get("query") ?? "").slice(0, 200),
    ...(page === undefined ? {} : { page }),
    ...(size === undefined ? {} : { size: Math.min(Math.max(size, 1), SIZE_MAX) }),
  }
}

async function list({ ctx, url }: Call): Promise<Result<unknown>> {
  const query = queryOf(url)
  return query === null ? bad("Unknown filter or page.") : ok(await listLinks(ctx, query))
}

async function changed({ ctx, url }: Call): Promise<Result<unknown>> {
  const of = url.searchParams.getAll("of")
  if (of.length > CHANGED_MAX || of.some((key) => key.length > KEY_MAX))
    return bad(`Ask for at most ${CHANGED_MAX} pages at once.`)
  return ok({ changed: await changedLinks(ctx, of) })
}

async function remove({ ctx, request }: Call): Promise<Result<unknown>> {
  const { id, several } = await body(request)
  const name = typeof id === "string" ? idIn(id) : null
  if (name === null) return bad("Name the link to delete.")
  return deleteLink(ctx, { id: name, several: several === true, elsewhere: true })
}

async function password({ ctx, url }: Call): Promise<Result<unknown>> {
  const id = idIn(url.searchParams.get("id") ?? "")
  return id === null ? bad("Name the link.") : linkPassword(ctx, id)
}

async function saveKey({ ctx, request }: Call): Promise<Result<unknown>> {
  const { key } = await body(request)
  return typeof key === "string" ? saveAccountKey(ctx, key.slice(0, 200)) : bad("Enter the key.")
}

async function removeKey({ ctx }: Call): Promise<Result<unknown>> {
  await removeAccountKey(ctx)
  return ok(await keyState(ctx))
}

const ROUTES = new Map<string, Route>([
  ["GET /api/share/key", async ({ ctx }) => ok(await keyState(ctx))],
  ["PUT /api/share/key", saveKey],
  ["DELETE /api/share/key", removeKey],
  ["POST /api/share/key/test", ({ ctx }) => testAccountKey(ctx)],
  ["GET /api/share/links", list],
  ["GET /api/share/links/far", ({ ctx }) => linksElsewhere(ctx)],
  ["GET /api/share/links/changed", changed],
  ["GET /api/share/links/password", password],
  ["POST /api/share/links/delete", remove],
])

export const accountRoute = (method: string, path: string): Route | undefined =>
  ROUTES.get(`${method} ${path}`)
