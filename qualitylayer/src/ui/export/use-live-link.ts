// Whether a page has a link that works, for the bar above it.

import type { SharePlace } from "../api-share.ts"
import { sharedUntilWords } from "../share-words.ts"
import { useShareRecord } from "./share-record.ts"

export function useLiveLink(place: SharePlace | null): { words: string } | null {
  const live = useShareRecord(place)?.live ?? null
  if (live === null || (live.ends !== null && live.ends <= Date.now())) return null
  return { words: sharedUntilWords(live.ends) }
}
