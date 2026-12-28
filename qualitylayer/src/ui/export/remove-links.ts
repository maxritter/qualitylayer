// Deleting a page's links from its card, one after the other.

import { linkId } from "../../core/share/link.ts"
import type { ShareLink, ShareState } from "../../core/share/types.ts"
import { shareLinksApi } from "../api-share.ts"
import { shareProblem } from "../share-words.ts"

export const DELETED_LATE = "ShipStatic took too long, so the link may still work. Try again."

/** What became of one deletion: closed, or taken by ShipStatic and still open. */
export type Told = (id: string, gone: boolean) => void

/** Deletes them in turn; whether every address was closed when it was looked at. */
export async function removeAll(ids: readonly string[], told: Told): Promise<boolean> {
  let closed = true
  for (const id of ids) {
    const { gone } = await shareLinksApi.remove(id)
    told(id, gone)
    closed = gone && closed
  }
  return closed
}

/** The old link goes once the new one is there; when it does not, the new one's card says so. */
export async function withoutOld(
  made: ShareState,
  old: ShareLink | null,
  told: Told,
): Promise<ShareState> {
  if (old === null) return made
  try {
    await removeAll([linkId(old.url)], told)
    return { ...made, earlier: Math.max(0, made.earlier - 1) }
  } catch (cause) {
    const why = shareProblem(cause, DELETED_LATE)
    const note = `The new link is ready, but the old one was not deleted. ${why}`
    return { ...made, note: [made.note, note].filter(Boolean).join(" ") }
  }
}
