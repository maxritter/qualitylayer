// Done on an artifact: the edits and the comments of this time go to the page's agent in one message, and
// what became of it is said in the bar. What did not arrive stays on the page.

import { useState } from "react"
import { changesMessage, type PageChange } from "../../../core/artifact/page-changes.ts"
import {
  contextualDraft,
  emptyMessageDraft,
  type MessageDraft,
} from "../../agent-window/conversation/context-draft.ts"
import type { QuickAskResult } from "../../quick-ask/deliver.ts"
import type { ArtifactMark } from "../ArtifactPageFrame.tsx"
import type { ArtifactPageMark, ArtifactTell } from "../artifact-page-props.ts"
import type { ReviewRequestDraft } from "../record-artifact-comment.ts"
import { type EditNote, type EditSends, editMessage, saidWith } from "./edit-notes.ts"
import { sentNotes } from "./note-store.ts"
import type { EditSent } from "./use-told.ts"

const nothing = () => undefined

/** Everything the agent gets: the words, the files, and the places they are about. */
export async function editDraft(
  notes: readonly EditNote[],
  changes: readonly PageChange[],
  tell: ArtifactTell,
  page: Pick<ArtifactPageMark, "file" | "html" | "page">,
): Promise<MessageDraft> {
  const text = editMessage(notes, changes, page.file ?? "the page")
  const places = notes.flatMap((note) => [...note.places])
  const last = places.at(-1)
  if (last === undefined) return { ...emptyMessageDraft(), recorded: true, text }
  const controls = {
    ...{ id: "edit", places, remove: nothing, sending: nothing, settled: nothing },
    closed: nothing,
  }
  const context = await tell.request({ ...last, ...page, controls }).context()
  const files = notes.flatMap(({ files }) => [...files])
  return { ...contextualDraft(context), recorded: true, text, files }
}

function reviewNotes(
  notes: readonly EditNote[],
  changes: readonly PageChange[],
  page: Pick<ArtifactPageMark, "file" | "html" | "page">,
): ReviewRequestDraft[] {
  const edits = changes.length
    ? changesMessage(changes, { file: page.file ?? "the page" })
    : undefined
  return notes.flatMap((note, index) => {
    const last = note.places.at(-1)
    if (!last) return []
    const controls = {
      id: "edit",
      places: note.places,
      remove: nothing,
      sending: nothing,
      settled: nothing,
      closed: nothing,
    }
    return [
      {
        mark: { ...last, ...page, controls },
        id: note.id,
        text: saidWith(note),
        files: note.files,
        ...(index === 0 && edits ? { edits } : {}),
      },
    ]
  })
}

/** Comments always go; edits alone only to an agent that is at work, not to start one for them. */
export function sendsOf(tell: ArtifactTell | undefined, comments: number): EditSends {
  if (tell === undefined) return "nobody"
  return comments > 0 || tell.listening ? "now" : "nobody"
}

const SAID: Record<Exclude<QuickAskResult["status"], "failed">, (agent: string) => string> = {
  delivered: (agent) => `${agent} has it`,
  queued: (agent) => `${agent} reads it next`,
  staged: () => "Ready in the agent panel",
  kept: () => "Kept as a comment",
}

/** On the page and in the bar: what became of the message, now and once the agent has it. */
async function follow(
  {
    key,
    agent,
    onSent,
    setSaid,
  }: {
    key: string
    agent: string
    onSent: (places: ArtifactMark[]) => void
    setSaid: (said: string | null) => void
  },
  { id }: MessageDraft,
  waiting: readonly EditNote[],
  result: Exclude<QuickAskResult, { status: "failed" }>,
): Promise<EditSent> {
  const received = result.status === "queued" ? result.received : undefined
  const arrived = sentNotes(key, waiting, { id, received }).then((got) => {
    if (got && waiting.length > 0) onSent(waiting.flatMap(({ places }) => [...places]))
    if (received) setSaid(got ? SAID.delivered(agent) : null)
  })
  setSaid(SAID[result.status](agent))
  if (received === undefined) await arrived
  return { received }
}

export function useEditDelivery({
  key,
  tell,
  page,
  notes,
  onSent,
  onVariation,
}: {
  /** Which page it is, as its comments are kept. */
  key: string
  tell: ArtifactTell | undefined
  page: () => Pick<ArtifactPageMark, "file" | "html" | "page">
  notes: () => readonly EditNote[]
  /** The words arrived: their places wait for the agent's revision. */
  onSent: (places: ArtifactMark[]) => void
  /** The agent draws one beside the page. */
  onVariation: () => void
}) {
  const [said, setSaid] = useState<string | null>(null)
  const deliver = async (
    changes: readonly PageChange[],
    withComments: boolean,
  ): Promise<EditSent | null> => {
    const waiting = withComments ? notes() : []
    if (tell === undefined || sendsOf(tell, waiting.length) !== "now") return null
    const source = page()
    const draft = await editDraft(waiting, changes, tell, source)
    const result = await tell.send(draft, reviewNotes(waiting, changes, source))
    if (result.status === "failed") throw new Error(result.reason)
    if (waiting.some(({ variation }) => variation)) onVariation()
    const { agentName: agent } = tell
    return follow({ key, agent, onSent, setSaid }, draft, waiting, result)
  }
  return { deliver, said, forget: () => setSaid(null) }
}
