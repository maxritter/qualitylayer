// Where the next shared version stands, from what the last one held.

import { randomUUID } from "node:crypto"
import { sha256 } from "./digest.ts"
import { SHARE_ANCESTORS_MAX } from "./limits.ts"
import type { KnownShare, Lineage } from "./types.ts"

/** What is kept of a page's last version: where it stands and the digest of what it held here. */
export type LastVersion = { lineage: Lineage; content: string }

/** One place in the history. The same content after another version is another place. */
const revisionAfter = (id: string, parent: string, content: string): string =>
  sha256(JSON.stringify([id, parent, content]))

/** The first version of a page that stands for itself. */
export function firstVersion(content: string, id: string = randomUUID()): Lineage {
  return { id, revision: revisionAfter(id, "", content), ancestors: [], round: 1 }
}

/** The version `content` is: the last one again when nothing changed, else the one after it. */
export function nextVersion(
  last: LastVersion | undefined,
  content: string,
  /** The identity a page without a history was given when it was built before. */
  known?: string,
): Lineage {
  if (last === undefined) return firstVersion(content, known)
  if (last.content === content) return last.lineage
  const { id, revision, ancestors, round } = last.lineage
  return {
    id,
    revision: revisionAfter(id, revision, content),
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
