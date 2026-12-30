import { toast } from "sonner"
import { shownArtifactRevision } from "../../core/artifact/review-revision.ts"
import type { MessageDraft } from "../agent-window/conversation/context-draft.ts"
import type { Api, ArtifactWhere } from "../api.ts"
import type { QuickAskResult } from "../quick-ask/deliver.ts"
import { anchorOf } from "../steps/stop/page-comments.ts"
import type { ArtifactPageMark } from "./artifact-page-props.ts"
import { artifactReviewChanged } from "./use-artifact-review-requests.ts"

export type ReviewRequestDraft = {
  mark: ArtifactPageMark
  id: string
  text: string
  files: readonly File[]
  edits?: string
}

/** Save the request once. Native delivery uploads its own files; an offline task record keeps them instead. */
export async function recordArtifactRequests(
  api: Pick<Api, "recordArtifactComment">,
  where: ArtifactWhere,
  requests: readonly ReviewRequestDraft[],
  delivered: boolean,
): Promise<boolean> {
  const write = api.recordArtifactComment
  if (!write) return false
  let recorded = false
  for (const { mark, id, text, files, edits } of requests) {
    const revision = mark.reviewRevision ?? shownArtifactRevision(mark.html)
    const remark = text.trim() || (files.length ? "Review the attached files." : "")
    if (!mark.file || !revision || !remark) continue
    await write(
      where,
      mark.file,
      { id, remark, revision, spot: anchorOf(mark), edits, delivered },
      delivered ? [] : files,
    )
    recorded = true
  }
  if (recorded) artifactReviewChanged()
  return recorded
}

/** Native delivery and the review record are separate. A failed save must not resend the message. */
export async function recordArtifactDelivery(
  api: Pick<Api, "recordArtifactComment">,
  where: ArtifactWhere,
  requests: readonly ReviewRequestDraft[],
  sent: QuickAskResult,
): Promise<QuickAskResult> {
  if (!requests.length || (sent.status !== "delivered" && sent.status !== "queued")) return sent
  const save = async () => {
    try {
      await recordArtifactRequests(api, where, requests, true)
    } catch (cause) {
      toast.error("The comment reached the agent. It could not be saved to the artifact.", {
        description: cause instanceof Error ? cause.message : undefined,
        action: { label: "Retry save", onClick: () => void save() },
      })
    }
  }
  if (sent.status === "queued" && sent.received) {
    const received = sent.received.then(async (got) => {
      if (got) await save()
      return got
    })
    return { ...sent, received }
  }
  await save()
  return sent
}

/** A launch and the field that asked for it may both confirm the same delivery. */
export function withArtifactReceipt(
  draft: MessageDraft,
  record: NonNullable<MessageDraft["reportDelivery"]>,
): MessageDraft {
  let delivered: Promise<QuickAskResult> | undefined
  return {
    ...draft,
    reportDelivery: (submitted, sent) => {
      if (sent.status !== "delivered") return record(submitted, sent)
      delivered ??= record(submitted, sent)
      return delivered
    },
  }
}

export function artifactRequestDraft(mark: ArtifactPageMark) {
  const id = crypto.randomUUID()
  return ({ text, files }: MessageDraft): ReviewRequestDraft => ({ mark, id, text, files })
}
