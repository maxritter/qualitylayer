import { shownArtifactRevision } from "../../core/artifact/review-revision.ts"
import type { MessageDraft } from "../agent-window/conversation/context-draft.ts"
import type { Api, ArtifactWhere } from "../api.ts"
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

export function artifactRequestDraft(mark: ArtifactPageMark) {
  const id = crypto.randomUUID()
  return ({ text, files }: MessageDraft): ReviewRequestDraft => ({ mark, id, text, files })
}
