// Where Done sends the edits and comments of an artifact in the Library: into the conversation of the
// agent at work on it, else to the agent chosen for it, which starts with them.

import type { Api } from "../api.ts"
import type { ArtifactPageMark, ArtifactTell } from "../artifact/artifact-page-props.ts"
import {
  artifactRequestDraft,
  type ReviewRequestDraft,
  recordArtifactDelivery,
  withArtifactReceipt,
} from "../artifact/record-artifact-comment.ts"
import type { useArtifactRecipient } from "../artifact/use-artifact-recipient.ts"
import { useArtifactStart } from "../quick-ask/agent-start.ts"
import type { QuickAskResult } from "../quick-ask/deliver.ts"
import type { QuickAskMark } from "../quick-ask/store.ts"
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
  const record = (requests: readonly ReviewRequestDraft[], sent: QuickAskResult) =>
    target?.kind === "artifact" ? recordArtifactDelivery(api, target, requests, sent) : sent
  const tell: ArtifactTell = {
    agentName: recipient.name,
    listening: recipient.running,
    request,
    send: async (draft, requests = []) => {
      const outgoing = withArtifactReceipt(draft, async (submitted, sent) => {
        const first = requests[0]
        if (!first || submitted.text === draft.text) return record(requests, sent)
        return record(
          [{ ...first, text: submitted.text, files: submitted.files, edits: undefined }],
          sent,
        )
      })
      const sent = await (start ? start.send(outgoing) : deliver(outgoing))
      return outgoing.reportDelivery?.(outgoing, sent) ?? sent
    },
  }
  return {
    tell,
    request: (mark: ArtifactPageMark): QuickAskMark => {
      const review = artifactRequestDraft(mark)
      return {
        ...request(mark),
        recordDelivery: async (draft, sent) => record([review(draft)], sent),
      }
    },
    ask: { task, agentName: recipient.name, show: open, deliver },
  }
}
