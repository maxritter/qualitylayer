// The agent beside the drawing and the draft it works on: what it is told, and what becomes of its
// draft once the person saves, merges or discards it.
import { useState } from "react"
import type { FactoryRef } from "../../../factory-contracts.ts"
import type { FactoryDraftApi } from "../../api-factories.ts"
import { factoryRunFor, isLiveRun } from "../../app-runs.ts"
import { factoryAskKey, sendQuickAsk } from "../../quick-ask/deliver.ts"
import { keepRequest } from "../../run/request-draft.ts"
import { useOptionalRuns } from "../../run-context.tsx"
import { askScope } from "../FactoryAgentPanel.tsx"
import { errorWords } from "../factory-format.ts"
import { useFactoryDraft } from "../use-factory-draft.ts"
import { useFactoryReset } from "./use-factory-reset.ts"

/** The newest session on this factory, and the draft it left or is working on. */
export function useAgentSession(draftApi: FactoryDraftApi | null, activeRef: FactoryRef) {
  const runs = useOptionalRuns()
  const newest = factoryRunFor(runs?.runs ?? [], activeRef)
  const live = newest !== undefined && isLiveRun(newest)
  const { draft, spec, problem, reload } = useFactoryDraft(
    draftApi,
    activeRef,
    `${newest?.id}:${newest?.generation}:${newest?.status}:${newest?.eventSequence}`,
  )
  /** Ends the open session; one that ended already stays as it is. */
  const stop = async () => {
    if (live) await runs?.control(newest.id, { action: "stop", generation: newest.generation })
  }
  return { live, run: live || draft ? newest : undefined, draft, spec, problem, reload, stop }
}

export type AgentSession = ReturnType<typeof useAgentSession>

export function useAgentTalk({
  activeRef,
  session,
  openAgent,
  setError,
}: {
  activeRef: FactoryRef
  session: AgentSession
  /** Puts the agent beside the drawing. */
  openAgent: () => void
  setError: (message: string) => void
}) {
  const { projectId, checkoutId, factoryId } = activeRef

  /** Sends words to the open session; without one they wait on the card that starts an agent. */
  return async function tell(text: string): Promise<boolean> {
    openAgent()
    if (!session.live) {
      keepRequest(askScope(projectId, factoryId), text)
      return false
    }
    const key = factoryAskKey({ project: projectId, checkout: checkoutId, factory: factoryId })
    const sent = await sendQuickAsk(key, { id: crypto.randomUUID(), text, files: [] })
    if (sent.status === "failed") setError(sent.reason)
    return sent.status !== "failed"
  }
}

export function useDraftSettling({
  draftApi,
  activeRef,
  session,
  tell,
  onSaved,
  setError,
}: {
  draftApi: FactoryDraftApi | null
  activeRef: FactoryRef
  session: AgentSession
  tell: (text: string) => Promise<boolean>
  /** The draft is the factory now: its definition is read again. */
  onSaved: () => Promise<unknown>
  setError: (message: string | null) => void
}) {
  const [showsChanges, setShowsChanges] = useState(false)
  /** Files that changed in the repository since the draft began. */
  const [moved, setMoved] = useState<readonly string[]>([])
  const [busy, setBusy] = useState(false)

  useFactoryReset(activeRef, () => {
    setShowsChanges(false)
    setMoved([])
  })

  async function settleDraft(step: (drafts: FactoryDraftApi) => Promise<void>) {
    if (!draftApi) return
    setBusy(true)
    setError(null)
    try {
      await step(draftApi)
    } catch (cause) {
      setError(errorWords(cause, "The draft could not be saved."))
    } finally {
      setBusy(false)
    }
  }

  const save = (over: boolean) =>
    settleDraft(async (drafts) => {
      const result = await drafts.save(activeRef, over)
      setMoved("moved" in result ? result.moved : [])
      if ("saved" in result) {
        setShowsChanges(false)
        await onSaved()
      }
      await session.reload()
    })

  const discard = () =>
    settleDraft(async (drafts) => {
      await session.stop()
      await drafts.discard(activeRef)
      setShowsChanges(false)
      setMoved([])
      await session.reload()
    })

  const merge = () =>
    settleDraft(async (drafts) => {
      const asksFor = `${moved.join(", ")} changed in the repository since this draft began. Compare the live factory with the draft and bring those changes into the draft.`
      if (!(await tell(asksFor))) return
      await drafts.merge(activeRef)
      setMoved([])
      await session.reload()
    })

  return { showsChanges, setShowsChanges, moved, busy, save, discard, merge }
}
