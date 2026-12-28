// The links the demo lists, made up from a few names: `count` of them, the newest first.

import type { SharedLink, ShareKind } from "../../core/share/types.ts"

const DAY = 86_400_000

const NAMES = [
  "Invoice list",
  "Sign-in with a passkey",
  "Export for Finance",
  "Search in orders",
  "Dark mode for emails",
  "Refund receipts by email, with the reason and the original invoice",
  "Price table",
]
const FOR = ["", " for resellers", " on the web", " for support", " after the audit", " by country"]
const PROJECTS = [
  ["pay", "acme/payments"],
  ["web", "website"],
  ["platform", "acme/platform"],
] as const
const KINDS: ShareKind[] = ["plan", "artifact", "verify"]
const LIVES = [7, null, 30, null, 14]
/** How many links each page has, in turn. */
const VERSIONS = [3, 1, 1, 2]

const pick = <T>(from: readonly T[], at: number): T => from[at % from.length] as T

function linkOf(at: number, group: number, round: number, key: boolean): SharedLink {
  const [projectId, projectName] = pick(PROJECTS, group)
  const kind = pick(KINDS, group)
  const locked = group % 5 < 3
  const made = Date.now() - at * 0.2 * DAY
  const days = key ? pick(LIVES, group + round) : 3
  const ends = days === null || made + days * DAY < Date.now() ? null : made + days * DAY
  const id = `quiet-harbour-${(at + 256).toString(16)}`
  return {
    ...{ id, url: `https://${id}.shipstatic.com/`, page: `${projectId}/page-${group}` },
    title: `${pick(NAMES, group)}${pick(FOR, Math.floor(group / NAMES.length))}`,
    ...{ projectId, projectName, kind, round, pages: kind === "artifact" ? 4 : 1 },
    ...{ at: made, ends, locked, deletable: key },
    ...(locked ? { passwordKnown: true as const } : {}),
  }
}

export function farLink(at: number): SharedLink {
  const id = `late-sail-${at + 24}`
  return {
    ...{ id, url: `https://${id}.shipstatic.com/`, page: id, title: "" },
    ...{ projectId: "", projectName: "", kind: "artifact" as const, round: 1, pages: 1 },
    ...{ at: Date.now() - at * 9 * DAY, ends: null, locked: at % 2 === 1, deletable: true },
    far: true,
  }
}

export function demoLinks(count: number, key: boolean): SharedLink[] {
  const made: SharedLink[] = []
  for (let group = 0; made.length < count; group++)
    for (let round = pick(VERSIONS, group); round > 0 && made.length < count; round--)
      made.push(linkOf(made.length, group, round, key))
  return made
}
