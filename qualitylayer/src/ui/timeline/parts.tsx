// Pieces the review and its cards share: a count in words and one evidence file, loaded once.

import { useEffect, useState } from "react"
import { evidenceName } from "../../core/docs/names.ts"
import type { Evidence } from "../api.ts"

export type LoadEvidence = (name: string) => Promise<Evidence>

export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

/** An evidence file, loaded once: null while it loads, an error message when it cannot be read. */
export function useEvidence(
  path: string,
  load: LoadEvidence,
): { evidence: Evidence | null; error: string | null } {
  const name = evidenceName(path)
  const [state, setState] = useState<{ evidence: Evidence | null; error: string | null }>({
    evidence: null,
    error: null,
  })
  useEffect(() => {
    let live = true
    setState({ evidence: null, error: null })
    load(name).then(
      (evidence) => live && setState({ evidence, error: null }),
      (e: Error) => live && setState({ evidence: null, error: e.message }),
    )
    return () => {
      live = false
    }
  }, [name, load])
  return state
}
