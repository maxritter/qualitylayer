import type { MessageDraft } from "../agent-window/conversation/context-draft.ts"
import type { Api } from "../api.ts"
import { sendQuickAsk, sentOrLeft } from "../quick-ask/deliver.ts"
import type { ArtifactTell } from "./artifact-page-props.ts"
import { type ReviewRequestDraft, recordArtifactRequests } from "./record-artifact-comment.ts"

type TaskDelivery = {
  api: Pick<Api, "artifactComment" | "recordArtifactComment">
  id: string
  file: string
  listening: boolean
  show(): void
  reload(): void
}

async function leaveOnTask(
  { api, id, file, reload }: TaskDelivery,
  draft: MessageDraft,
  requests: readonly ReviewRequestDraft[],
  reason: string,
) {
  const where = { scope: "task" as const, id }
  const kept = await recordArtifactRequests(api, where, requests, false)
  if (!kept) {
    if (!api.artifactComment || draft.files.length) throw new Error(reason)
    await api.artifactComment(where, file, draft.text)
  }
  reload()
}

export function taskArtifactSender(options: TaskDelivery): ArtifactTell["send"] {
  const { api, id, listening, show } = options
  const where = { scope: "task" as const, id }
  return async (draft, requests = []) => {
    if (listening) await recordArtifactRequests(api, where, requests, true)
    const sent = await sendQuickAsk(id, draft, { show, wait: listening ? 1500 : 0 })
    if (sent.status !== "failed") {
      if (!listening) await recordArtifactRequests(api, where, requests, true)
      return sent
    }
    if (listening && !sent.unavailable) return sent
    return sentOrLeft(sent, () => leaveOnTask(options, draft, requests, sent.reason))
  }
}
