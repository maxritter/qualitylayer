import { useCallback, useEffect, useRef, useState } from "react"
import type { FactoryDraftState, FactoryRef, FactorySpec } from "../../factory-contracts.ts"
import type { FactoryDraftApi } from "../api-factories.ts"
import { useEventCount } from "../hooks-stream.ts"

type Seen = {
  key: string
  draft: FactoryDraftState | null
  /** The last draft that could be drawn: it stays while the agent is in the middle of an edit. */
  spec: FactorySpec | null
}

/** Names a repository's own factory; empty for a built-in one, which has no draft. */
function draftableKey({ projectId, checkoutId, factoryId }: FactoryRef): string {
  const own = projectId !== "" && checkoutId !== "" && !factoryId.startsWith("ql/")
  return own && factoryId ? `${projectId} ${checkoutId} ${factoryId}` : ""
}

const drawableSpec = (
  draft: FactoryDraftState | null,
  lastDrawn: FactorySpec | null,
): FactorySpec | null => (draft ? (draft.spec ?? lastDrawn) : null)

/**
 * The draft of the open factory. It is read when the factory opens, when a file of a draft changes
 * and when its agent's session moves on; `moment` is what that session last did.
 */
export function useFactoryDraft(api: FactoryDraftApi | null, ref: FactoryRef, moment: string) {
  const { projectId, checkoutId, factoryId } = ref
  const key = draftableKey(ref)
  const [seen, setSeen] = useState<Seen | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const latest = useRef(0)
  const changes = useEventCount("factories")

  const reload = useCallback(async () => {
    if (!api || !key) return
    const at = ++latest.current
    try {
      const draft = await api.read({ projectId, checkoutId, factoryId })
      if (at !== latest.current) return
      setProblem(null)
      setSeen((before) => ({
        key,
        draft,
        spec: drawableSpec(draft, before?.key === key ? before.spec : null),
      }))
    } catch (cause) {
      if (at !== latest.current) return
      setProblem(cause instanceof Error ? cause.message : "Could not read the draft.")
    }
  }, [api, key, projectId, checkoutId, factoryId])

  // biome-ignore lint/correctness/useExhaustiveDependencies: a change of the draft or its session reads it again
  useEffect(() => {
    void reload()
  }, [reload, changes, moment])

  const current = seen?.key === key ? seen : null
  return { draft: current?.draft ?? null, spec: current?.spec ?? null, problem, reload }
}
