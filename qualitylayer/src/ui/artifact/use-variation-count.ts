// How many variations a page has, for the switch above it: read once per page and revision, then kept
// by the open Variations view itself.

import { useEffect, useState } from "react"
import { artifactCanvas } from "../api-artifacts.ts"
import type { ArtifactManager } from "./ArtifactManage.tsx"

export function useVariationCount(manager: ArtifactManager | undefined, html: string | null) {
  const [count, setCount] = useState(0)
  const id = manager?.where.id
  const scope = manager?.where.scope
  const file = manager?.file
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new revision may come with a variation
  useEffect(() => {
    if (id === undefined || scope === undefined || file === undefined || html === null) return
    let alive = true
    artifactCanvas({ id, scope }, file).then(
      (doc) => {
        if (alive) setCount(doc.variations.length)
      },
      () => {
        if (alive) setCount(0)
      },
    )
    return () => {
      alive = false
    }
  }, [id, scope, file, html])
  return { count, setCount }
}
