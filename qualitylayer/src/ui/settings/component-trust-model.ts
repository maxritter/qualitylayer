// What Permissions says about a checkout and its grants: which checkout a request names, a grant's origin, and digests and paths cut to fit.

import type { ComponentGrant, ComponentScope } from "../../factory-contracts.ts"

export type TrustScopeOption = ComponentScope & {
  label: string
  checkoutPath: string
}

export const keyOf = (scope: ComponentScope) => `${scope.projectId}:${scope.checkoutId}`

/**
 * The checkout a request names: its exact checkout, else the repository's first, else the first of
 * all. A checkout is named by its path or its server id, so either matches.
 */
export function requestedScope(
  scopes: readonly TrustScopeOption[],
  requested: { projectId: string; checkoutId?: string } | undefined,
): TrustScopeOption | undefined {
  if (requested !== undefined) {
    const own = scopes.filter((scope) => scope.projectId === requested.projectId)
    const exact = own.find(
      (scope) =>
        requested.checkoutId !== undefined &&
        (scope.checkoutId === requested.checkoutId || scope.checkoutPath === requested.checkoutId),
    )
    if (exact ?? own[0]) return exact ?? own[0]
  }
  return scopes[0]
}

export function originOf(grant: ComponentGrant): "local" | "import" | "builtin" {
  if (grant.id.startsWith("ql/")) return "builtin"
  if (grant.id.startsWith("local/") || !grant.id.includes("/")) return "local"
  return "import"
}

export function shortDigest(digest: string): string {
  const clean = digest.replace(/^sha256:/, "")
  if (clean.length <= 16) return digest
  return `sha256:${clean.slice(0, 8)}…${clean.slice(-6)}`
}

/** Keeps both the leading root and the trailing checkout basename readable at tight widths. */
export function middleTruncatePath(path: string, max = 48): string {
  if (path.length <= max) return path
  const sep = path.lastIndexOf("/")
  const tail = sep > 0 ? path.slice(sep) : path.slice(-20)
  const keepTail = tail.length <= max - 12 ? tail : path.slice(-(max - 12))
  const headLen = Math.max(8, max - keepTail.length - 1)
  return `${path.slice(0, headLen)}…${keepTail}`
}

/** One grant among a checkout's: what it allows, by kind, id and exact digest. */
export function grantKey(grant: Pick<ComponentGrant, "kind" | "id" | "digest">): string {
  return `${grant.kind}:${grant.id}:${grant.digest}`
}
