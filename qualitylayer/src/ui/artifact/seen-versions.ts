// The newest version of each artifact this browser showed: what "New since you looked" is held against.

import { useEffect, useState } from "react"
import type { ArtifactWhere } from "../api.ts"
import { store, stored } from "../prefs.ts"

const KEY = "qualitylayer-artifact-versions-seen"
/** The artifacts remembered; the ones looked at longest ago fall off. */
const KEPT = 300

function load(): Record<string, number> {
  try {
    const parsed = JSON.parse(stored(KEY, "{}")) as unknown
    return parsed !== null && typeof parsed === "object" ? (parsed as Record<string, number>) : {}
  } catch {
    return {}
  }
}

export const versionKey = ({ scope, id }: ArtifactWhere, file: string) => `${scope}:${id}:${file}`
const seenVersion = (key: string): number | undefined => load()[key]

export function noteSeenVersion(key: string, version: number): void {
  const { [key]: _was, ...rest } = load()
  const entries = [...Object.entries(rest), [key, version] as const]
  store(KEY, JSON.stringify(Object.fromEntries(entries.slice(-KEPT))))
}

/** What is new: the version this browser showed last, once a newer one that somebody else made is here. */
export function useNews(
  key: string,
  list: readonly { version: number; byYou?: true }[],
  onNewest: boolean,
) {
  const [news, setNews] = useState<{ key: string; from: number }>()
  const newest = list[0]?.version
  useEffect(() => {
    if (!key || newest === undefined || !onNewest) return
    const look = () => {
      if (document.visibilityState !== "visible") return
      const before = seenVersion(key)
      if (before === newest) return
      const own = list.every(({ version, byYou }) => byYou || version <= (before ?? newest))
      if (before !== undefined && before < newest && !own) setNews({ key, from: before })
      noteSeenVersion(key, newest)
    }
    look()
    document.addEventListener("visibilitychange", look)
    return () => document.removeEventListener("visibilitychange", look)
  }, [key, newest, list, onNewest])
  return [news?.key === key ? news : undefined, () => setNews(undefined)] as const
}
