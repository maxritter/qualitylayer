// Done on a stop's page tells its agent what the person changed, the way a comment on that page reaches
// it: at the Plan at once, into the open session or as a note that wakes the planner; at a stop that
// takes a decision the words wait and go back with it.

import { changesMessage, type PageChange } from "../../../core/artifact/page-changes.ts"
import { emptyMessageDraft } from "../../agent-window/conversation/context-draft.ts"
import type { Api } from "../../api.ts"
import { type EditNote, editMessage } from "../../artifact/edit/edit-notes.ts"
import type { EditSent } from "../../artifact/edit/use-told.ts"
import { type PreviewAsk, previewDelivery } from "../../artifact/use-preview-ask.ts"
import { statusLabel } from "../../quick-ask/QuickAskParts.tsx"

export type EditTold = (
  changes: readonly PageChange[],
  /** The comments made meanwhile, where they waited for Done. */
  notes?: readonly EditNote[],
) => Promise<(EditSent & { id?: string }) | null>

export function editTold({
  task,
  file,
  plan,
  open,
  waits,
  ask,
  api,
  reload,
}: {
  task: string
  file: string
  /** The Plan's page: its document has to say the same. */
  plan: boolean
  open: boolean
  /** The stop takes the words with its decision. */
  waits: boolean
  ask: PreviewAsk | undefined
  api: Pick<Api, "artifactComment"> | undefined
  reload: (() => void) | undefined
}): EditTold {
  return async (changes, notes = []) => {
    const about = { file, ...(plan ? { document: "01-plan.md", decided: !open } : {}) }
    const said = [
      ...(changes.length > 0 ? [changesMessage(changes, about)] : []),
      ...(notes.length > 0 ? [editMessage(notes, [], file)] : []),
    ]
    if (said.length === 0) return null
    const text = said.join("\n\n")
    if (waits && api !== undefined) {
      await api.artifactComment({ scope: "task", id: task }, file, text)
      reload?.()
      return { words: "Kept · your changes go back with your decision" }
    }
    if (ask === undefined) return null
    const draft = {
      ...emptyMessageDraft(),
      recorded: true as const,
      text,
      files: notes.flatMap((note) => [...note.files]),
    }
    const sent = await previewDelivery(ask, () => file)(draft)
    if (sent.status === "failed") throw new Error(sent.reason)
    reload?.()
    return {
      id: draft.id,
      words: statusLabel(sent, ask.agentName ?? "the agent"),
      received: sent.status === "queued" ? sent.received : undefined,
    }
  }
}
