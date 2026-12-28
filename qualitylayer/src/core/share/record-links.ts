// The links of one shared page in its record: every one that still works stays, the newest first.

import { stillWorks } from "./link-list.ts"
import type { ShareKind, ShareLink } from "./types.ts"

export type KeptLink = ShareLink & {
  /** The digest of what the page held when the link was made; an exported file moves the page's on. */
  holds: string
  kind?: ShareKind
  round?: number
  /** How many pages a reader sees. */
  pages?: number
  /** ShipStatic took the deletion, and the address was still open when it was last looked at. */
  deleting?: true
}

type Stored = { links?: unknown; link?: unknown; linked?: unknown }

const isLink = (value: unknown): value is KeptLink => {
  const link = value as Partial<KeptLink> | null
  return (
    typeof link?.url === "string" &&
    typeof link.at === "number" &&
    typeof link.holds === "string" &&
    (link.ends === null || typeof link.ends === "number")
  )
}

/** The links a record holds that still work. Until version 16 a page had one: `link`, with `linked`. */
export function linksOf({ links, link, linked = "" }: Stored, now: number): KeptLink[] {
  const one = typeof link === "object" && link !== null ? [{ ...link, holds: linked }] : []
  const stored: unknown[] = Array.isArray(links) ? links : one
  return stored.filter(isLink).filter((each) => stillWorks(each, now))
}

/** Both lists as one, the newest first; the same address counts once. */
export function joined(links: readonly KeptLink[], more: readonly KeptLink[] = []): KeptLink[] {
  const byUrl = new Map([...more, ...links].map((link) => [link.url, link]))
  return [...byUrl.values()].sort((a, b) => b.at - a.at)
}

/** What a reader is shown of a link: what the record adds to it stays in the record. */
export function shownLink(link: KeptLink): ShareLink {
  const { holds: _h, kind: _k, round: _r, pages: _p, deleting: _d, ...shown } = link
  return shown
}
