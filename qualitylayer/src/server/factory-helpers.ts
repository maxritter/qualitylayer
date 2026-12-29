// Shared checkout resolution, repository paths and response formatting helpers for
// `server/factory-routes.ts` & `component-routes.ts`.

import { createHash } from "node:crypto"
import { realpathSync } from "node:fs"
import { resolve } from "node:path"
import { canonicalFactoryId } from "../core/factory/discovery.ts"
import { checkoutIdOf } from "../core/factory-runtime/paths.ts"
import type { Ctx } from "../ctx.ts"
import { RESERVED_FACTORY_NAMES } from "../factory-contracts.ts"
import { registeredProjects } from "./api-projects.ts"

export function sha256(text: string): string {
  return createHash("sha256").update(text).digest("hex")
}

export function okJson(data: Record<string, unknown>, status = 200): Response {
  return Response.json({ ok: true, ...data }, { status, headers: { "cache-control": "no-store" } })
}

export function errJson(
  status: number,
  code: string,
  message: string,
  extra: Record<string, unknown> = {},
): Response {
  return Response.json(
    { ok: false, error: { code, message }, ...extra },
    { status, headers: { "cache-control": "no-store" } },
  )
}

export function forbiddenWatchOnly(): Response {
  return errJson(
    403,
    "forbidden",
    "This browser can watch; edit factories from the App or a browser it opened.",
  )
}

export type ResolvedCheckout = {
  projectId: string
  checkoutId: string
  root: string
}

function tryRealpath(path: string): string | null {
  try {
    return realpathSync(path)
  } catch {
    return path.startsWith("/") ? resolve(path) : null
  }
}

function matchesCheckout(
  path: string,
  requestedCheckoutId: string,
  reqCanonical: string | null,
): boolean {
  if (checkoutIdOf(path) === requestedCheckoutId) return true
  if (reqCanonical === null) return false
  const pCanonical = tryRealpath(path) ?? resolve(path)
  return pCanonical === reqCanonical || resolve(path) === resolve(requestedCheckoutId)
}

/** Resolve `(projectId, checkoutId?)` strictly against registered live project checkouts. */
export async function resolveCheckout(
  ctx: Ctx,
  projectId: string,
  requestedCheckoutId?: string | null,
): Promise<ResolvedCheckout | null> {
  if (!projectId) return null
  const projects = await registeredProjects(ctx)
  const project = projects.find((p) => p.id === projectId)
  if (!project) return null
  const livePaths: string[] = []
  for (const p of project.paths) {
    if (typeof p === "string" && (await ctx.fs.exists(p))) livePaths.push(p)
  }
  if (livePaths.length === 0) return null
  if (!requestedCheckoutId || requestedCheckoutId === "default") {
    const first = livePaths[0] as string
    return { projectId, checkoutId: checkoutIdOf(first), root: first }
  }
  const reqCanonical = tryRealpath(requestedCheckoutId)
  const matched = livePaths.find((p) => matchesCheckout(p, requestedCheckoutId, reqCanonical))
  return matched ? { projectId, checkoutId: checkoutIdOf(matched), root: matched } : null
}

/** Validate a user-chosen repo factory/component folder name against reserved names & syntax. */
export function assertValidRepoItemName(name: string): string {
  const trimmed = name.trim()
  if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(trimmed)) {
    throw new Error("Name must be 1–64 lowercase letters, digits, or hyphens.")
  }
  if (RESERVED_FACTORY_NAMES.includes(trimmed)) {
    throw new Error(`"${trimmed}" is reserved and cannot be used as a repository factory name.`)
  }
  return trimmed
}

/** Without a project it names a built-in factory or one of the person's own. */
export function parseFactoryRefFromParams(
  url: URL,
): { projectId: string; checkoutId: string; factoryId: string } | null {
  const projectId = url.searchParams.get("projectId") ?? ""
  const checkoutId = url.searchParams.get("checkoutId") ?? ""
  const factoryId = url.searchParams.get("factoryId") ?? ""
  if (!factoryId) return null
  return { projectId, checkoutId, factoryId: canonicalFactoryId(factoryId) }
}
