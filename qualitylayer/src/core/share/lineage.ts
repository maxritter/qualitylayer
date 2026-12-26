// Where the next shared version stands, from what the last one held.

import { randomUUID } from "node:crypto"
import { SHARE_ANCESTORS_MAX } from "./limits.ts"
import type { KnownShare, Lineage } from "./types.ts"

/** What is kept of a page's last version: where it stands and the digest of what it held here. */
export type LastVersion = { lineage: Lineage; content: string }

/** The version `content` is: the last one again when nothing changed, else the one after it. */
export function nextVersion(last: LastVersion | undefined, content: string): Lineage {
  if (last === undefined) return { id: randomUUID(), revision: content, ancestors: [], round: 1 }
  if (last.content === content) return last.lineage
  const { id, revision, ancestors, round } = last.lineage
  return {
    id,
    revision: content,
    ancestors: [revision, ...ancestors].slice(0, SHARE_ANCESTORS_MAX),
    round: round + 1,
  }
}

/** How an opened version stands to the one that is here. */
export function relationOf(opened: Lineage, here: Lineage): KnownShare["relation"] {
  if (opened.revision === here.revision) return "same"
  if (opened.ancestors.includes(here.revision)) return "newer"
  return here.ancestors.includes(opened.revision) ? "older" : "other"
}
