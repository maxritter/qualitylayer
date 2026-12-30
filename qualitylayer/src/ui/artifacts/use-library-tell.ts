// Where Done sends the edits and comments of an artifact in the Library: into the conversation of the
// agent at work on it, else to the agent chosen for it, which starts with them.

import type { MessageDraft } from "../agent-window/conversation/context-draft.ts"
import type { Api } from "../api.ts"
import type { ArtifactPageMark, ArtifactTell } from "../artifact/artifact-page-props.ts"
import {
  artifactRequestDraft,
  type ReviewRequestDraft,
  recordArtifactRequests,
} from "../artifact/record-artifact-comment.ts"
import type { useArtifactRecipient } from "../artifact/use-artifact-recipient.ts"
import { useArtifactStart } from "../quick-ask/agent-start.ts"
import {
  type artifactContextTarget,
  libraryArtifactDelivery,
  libraryArtifactMark,
  libraryAskKey,
} from "./artifact-context.ts"

export function useLibraryTell({
  api,
  target,
  title,
  file,
  recipient,
  open,
}: {
  api: Pick<Api, "artifactContext" | "recordArtifactComment">
  target: ReturnType<typeof artifactContextTarget>
  title: string
  file: string
  recipient: ReturnType<typeof useArtifactRecipient>
  /** Opens the agent's panel. */
  open: () => void
}) {
  const task = libraryAskKey(target, file)
  const deliver = libraryArtifactDelivery({
    target,
    running: recipient.running,
    validate: recipient.confirmedOwner,
    blocked: Boolean(recipient.sibling),
    open,
  })
  const start = useArtifactStart(task, deliver, recipient.name)
  const request = (mark: ArtifactPageMark) => libraryArtifactMark({ api, target, title, mark })
  const record = async (requests: readonly ReviewRequestDraft[]) => {
    if (target?.kind === "artifact") await recordArtifactRequests(api, target, requests, true)
  }
  const tell: ArtifactTell = {
    agentName: recipient.name,
    listening: recipient.running,
    request,
    send: async (draft: MessageDraft, requests = []) => {
      await record(requests)
      return start ? start.send(draft) : deliver(draft)
    },
  }
  return {
    tell,
    request: (mark: ArtifactPageMark) => {
      const review = artifactRequestDraft(mark)
      return { ...request(mark), prepare: (draft: MessageDraft) => record([review(draft)]) }
    },
    ask: { task, agentName: recipient.name, show: open, deliver },
  }
}
