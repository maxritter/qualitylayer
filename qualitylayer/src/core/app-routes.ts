// Canonical App routes shared by the CLI and browser-opening server actions.

import { isArtifactParts, isValidRoutePart, SEGMENT } from "./app-route-parts.ts"
import { FLOW_STEPS } from "./flow.ts"

const ARITY = new Map<string, readonly [number, number]>([
  ["task", [1, 3]],
  ["ask", [2, 2]],
  ["artifact", [2, 3]],
  ["board", [0, 2]],
  ["product", [0, 3]],
])

/** Use the same checked route for CLI artifact opening and explicit App links. */
export function artifactAppRoute(
  scope: "project" | "task",
  id: string,
  file: string,
  section?: string,
  query?: string,
): string | null {
  return routeOf(
    `${scope === "project" ? "artifact" : "task"}/${encodeURIComponent(id)}/${encodeURIComponent(file)}${section === undefined ? "" : `/${encodeURIComponent(section)}`}${query === undefined ? "" : `?query=${encodeURIComponent(query)}`}`,
  )
}

export function artifactQuery(query: string): string | null {
  if (
    query.length > 2048 ||
    Array.from(query).some((char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127)
  )
    return null
  const normalized = new URLSearchParams(query.replace(/^\?/, "")).toString()
  return normalized.length <= 2048 ? normalized : null
}

/**
 * `machine/<id>[/<place>]`: a machine of this computer's list (the page checks the id against the list)
 * and a place on it, which is any place below and never another machine. The shell's link parser keeps
 * the same forms (`links.rs`).
 */
function machineRoute(parts: string[]): string | null {
  const [, id, ...place] = parts
  if (id === undefined || !SEGMENT.test(id) || id === "." || id === "..") return null
  if (place.length === 0) return parts.join("/")
  // Board and Product have roots. Bare task ids and nested machines are not places.
  if (place[0] === "machine") return null
  if (place.length === 1 && place[0] !== "board" && place[0] !== "product") return null
  const inner = place.join("/")
  return routeOf(inner) === inner ? parts.join("/") : null
}

function routeWithQuery(route: string, mark: number): string | null {
  const path = route.slice(0, mark)
  const params = new URLSearchParams(route.slice(mark + 1))
  const value = params.get("query")
  const normalized = value === null ? null : artifactQuery(value)
  if (normalized === null || [...params.keys()].length !== 1) return null
  if (!isArtifactParts(path.split("/"))) return null
  const checked = routeOf(path)
  return checked ? `${checked}?query=${encodeURIComponent(normalized)}` : null
}

function validateRouteArity(route: string, parts: readonly string[]): string | null {
  if (parts.length === 1 && parts[0] !== "board" && parts[0] !== "product") return `task/${route}`
  if (
    parts[0] === "product" &&
    parts[2] &&
    !["prd", "brief", "personas", "research", "design", "makekit"].includes(parts[2])
  )
    return null
  if (parts.length > 3 && parts[0] === "task" && parts[2] === "artifacts") return null
  if (parts[0] === "step") {
    return parts.length === 3 && FLOW_STEPS.some((step) => step.id === parts[2]) ? route : null
  }
  const arity = ARITY.get(parts[0] ?? "")
  const count = parts.length - 1
  return arity !== undefined && count >= arity[0] && count <= arity[1] ? route : null
}

/**
 * The link route for a task/document/heading, ask, step or project artifact. Artifact
 * documents encode the slashes of their known folder; no other escape or free path is accepted.
 */
export function routeOf(route: string): string | null {
  const mark = route.indexOf("?")
  if (mark !== -1) return routeWithQuery(route, mark)
  const parts = route.split("/")
  if (parts[0] === "machine") return machineRoute(parts)
  if (!parts.every((part, index) => isValidRoutePart(part, index, parts))) return null
  return validateRouteArity(route, parts)
}
