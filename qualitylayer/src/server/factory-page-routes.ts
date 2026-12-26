// `/api/factories/pages`: the pages a repository and this person give every factory without one of its
// own (core/factory/page-sources.ts), as the Studio reads, writes and removes them.

import { dirname } from "node:path"
import { PAGE_SURFACES, sharedPageFile } from "../core/factory/page-files.ts"
import { checkSharedPage, readSharedPage, sharedPagePath } from "../core/factory/page-sources.ts"
import type { Ctx } from "../ctx.ts"
import type { SharedPageView, SharedPageWrite, SharedPlace } from "../factory-contracts.ts"
import {
  errJson,
  forbiddenWatchOnly,
  okJson,
  type ResolvedCheckout,
  resolveCheckout,
  sha256,
} from "./factory-helpers.ts"
import type { FactoryRouteDeps } from "./factory-routes.ts"
import { body } from "./http-result.ts"

const PLACES: readonly SharedPlace[] = ["repository", "person"]

/** The checkout the pages are for; without a repository only this person's are. */
const checkoutFor = (
  ctx: Ctx,
  projectId: string,
  checkoutId: string,
): Promise<ResolvedCheckout | null> | ResolvedCheckout =>
  projectId === ""
    ? { projectId: "", checkoutId: "", root: ctx.home }
    : resolveCheckout(ctx, projectId, checkoutId)

async function viewOf(
  ctx: Ctx,
  root: string,
  { surface, place }: Pick<SharedPageView, "surface" | "place">,
): Promise<SharedPageView> {
  const text = await readSharedPage(ctx, sharedPagePath(ctx, root, place, surface))
  return {
    surface,
    place,
    file: sharedPageFile(place, surface),
    text,
    digest: text === null ? null : sha256(text),
  }
}

export async function handleSharedPages(deps: FactoryRouteDeps, url: URL): Promise<Response> {
  const { ctx } = deps
  const checkout = await checkoutFor(
    ctx,
    url.searchParams.get("projectId") ?? "",
    url.searchParams.get("checkoutId") ?? "",
  )
  if (!checkout) return errJson(404, "not_found", "Project or checkout not found.")
  const places = PLACES.filter((place) => place === "person" || checkout.projectId !== "")
  const pages = await Promise.all(
    PAGE_SURFACES.flatMap((surface) =>
      places.map((place) =>
        viewOf(ctx, checkout.root, { surface, place }).catch(
          // No task takes a page that cannot be read either (page-sources.ts); a save says why.
          () => ({
            surface,
            place,
            file: sharedPageFile(place, surface),
            text: null,
            digest: null,
          }),
        ),
      ),
    ),
  )
  return okJson({ pages })
}

export async function handleWriteSharedPage(
  deps: FactoryRouteDeps,
  request: Request,
): Promise<Response> {
  if (!deps.mayChange) return forbiddenWatchOnly()
  const { ctx } = deps
  const raw = (await body(request)) as Partial<
    SharedPageWrite & { projectId: string; checkoutId: string }
  >
  const surface = PAGE_SURFACES.find((each) => each === raw.surface)
  const place = PLACES.find((each) => each === raw.place)
  const text = raw.text ?? null
  const projectId = raw.projectId ?? ""
  if (surface === undefined || place === undefined || (place === "repository" && projectId === ""))
    return errJson(400, "bad_args", "Expected a page's surface, its place and its text.")
  const checkout = await checkoutFor(ctx, projectId, raw.checkoutId ?? "")
  if (!checkout) return errJson(404, "not_found", "Project or checkout not found.")
  const { root, ...scope } = checkout
  if (text !== null) {
    const at = { checkoutRoot: root, scope, place, surface }
    const [first] = (await checkSharedPage(ctx, at, text)).problems
    if (first !== undefined)
      return errJson(422, "validation_failed", `Line ${first.line ?? 1}: ${first.message}`)
  }
  const path = sharedPagePath(ctx, root, place, surface)
  return ctx.fs.withLock(`${path}.lock`, async () => {
    const page = await viewOf(ctx, root, { surface, place })
    if (page.digest !== (raw.expectedDigest ?? null))
      return errJson(409, "conflict", `${page.file} changed on disk.`, { page })
    if (text !== null) {
      await ctx.fs.mkdir(dirname(path))
      await ctx.fs.atomicWrite(path, text)
    } else if (page.text !== null) await ctx.fs.remove(path)
    deps.onMutated?.()
    return okJson({ saved: true })
  })
}
