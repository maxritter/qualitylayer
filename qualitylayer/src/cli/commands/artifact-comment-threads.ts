// `artifact comments <name> --resolved`, `reopen <id>` and `reply <id>`: the App's threads.

import {
  addArtifactThread,
  artifactThreads,
  setArtifactThreadState,
} from "../../core/artifact/feedback.ts"
import {
  addressArtifactRequest,
  reviewThreads,
  setArtifactRequestState,
} from "../../core/artifact/review-comments.ts"
import { type ArtifactFile, type ArtifactHome, commentsHolder } from "../../core/artifact/store.ts"
import { failure } from "../../core/artifact/workspace.ts"
import { type Ctx, ok, type Result } from "../../ctx.ts"
import type { CommentThread } from "../../interaction/contracts.ts"
import { quotedComment } from "./artifact-comments.ts"
import { type ArtifactFlags, badArgs } from "./artifact-shared.ts"

const threadRow = (thread: CommentThread) => ({
  id: thread.id,
  state: thread.state,
  comments: thread.comments.map(({ id, remark, answer }) => ({
    id,
    remark,
    ...(answer !== undefined ? { answer } : {}),
  })),
})

/** The resolved comments of the page, whose ids `reopen` takes. */
export async function resolvedCommentsSub(
  ctx: Ctx,
  home: ArtifactHome,
  entry: ArtifactFile,
  page: ArtifactFile,
): Promise<Result<unknown>> {
  const threads =
    home.scope === "task" ? await artifactThreads(ctx, commentsHolder(ctx, home), page.file) : []
  const resolved = threads.filter(
    (thread) => thread.state === "resolved" && !thread.comments[0]?.artifactReview,
  )
  const review = await reviewCommentRows(ctx, home, page.file, true)
  return ok({
    artifact: entry.name,
    file: page.file,
    resolved: [...resolved.map(threadRow), ...review],
  })
}

type Asked = { action: string | undefined; id: string; words: string }

async function readAsked(
  ctx: Ctx,
  name: string,
  rest: string[],
  flags: ArtifactFlags,
): Promise<Result<Asked>> {
  const [action, id, ...more] = rest
  const known = Object.keys(flags).every((key) => ["project", "page", "asked"].includes(key))
  if (!id || more.length > 0 || !known)
    return badArgs(
      `usage: qualitylayer artifact comments ${name} reopen|reply <id> --asked "<the person's words>" [--page <page>]`,
    )
  const quoted = await quotedComment(ctx, flags)
  return quoted.ok ? ok({ action, id, words: quoted.data }) : quoted
}

/** The App's Reopen, and the person's reply. They closed the thread, so reopening is on their words too. */
export async function threadCommentSub(
  ctx: Ctx,
  home: ArtifactHome,
  entry: ArtifactFile,
  page: ArtifactFile,
  { rest, flags }: { rest: string[]; flags: ArtifactFlags },
): Promise<Result<unknown>> {
  const asked = await readAsked(ctx, entry.name, rest, flags)
  if (!asked.ok) return asked
  const { action, id, words } = asked.data
  const holder = commentsHolder(ctx, home)
  const threads = await artifactThreads(ctx, holder, page.file)
  const thread = threads.find((each) => each.id === id || each.comments.some((c) => c.id === id))
  if (!thread) return badArgs(`No comment ${id} on ${page.file}; --page names another page`)
  const reopen = action === "reopen"
  if (reopen === (thread.state === "open"))
    return badArgs(
      reopen
        ? `Comment ${id} is open already`
        : `Comment ${id} is resolved. Reopen it first: artifact comments reopen`,
    )
  try {
    const changed = !reopen
      ? await addArtifactThread(ctx, holder, page.file, { remark: words, thread: thread.id })
      : thread.comments[0]?.artifactReview
        ? await setArtifactRequestState(ctx, home, page.file, thread.id, true)
        : await setArtifactThreadState(ctx, holder, page.file, thread.id, true)
    return ok({ artifact: entry.name, thread: threadRow(changed) })
  } catch (cause) {
    return failure(cause)
  }
}

export async function addressCommentSub(
  ctx: Ctx,
  home: ArtifactHome,
  entry: ArtifactFile,
  page: ArtifactFile,
  { rest, flags }: { rest: string[]; flags: ArtifactFlags },
): Promise<Result<unknown>> {
  const [, id, ...more] = rest
  const { revision, note } = flags
  if (!id || more.length || typeof revision !== "string")
    return badArgs(
      'Use artifact comments <name> address <id> --revision <saved revision> --note "<what changed>" [--page <page>].',
    )
  if (typeof note !== "string" || !note.trim() || note.length > 10_000)
    return badArgs('Use --note "<what changed>" to describe this revision.')
  try {
    const addressed = await addressArtifactRequest(ctx, home, page.file, {
      id,
      revision,
      note: note.trim(),
    })
    return ok({ artifact: entry.name, id, addressed, state: "open" })
  } catch (cause) {
    return failure(cause)
  }
}

export async function reviewCommentRows(
  ctx: Ctx,
  home: ArtifactHome,
  file: string,
  resolved = false,
) {
  return (await reviewThreads(ctx, home, file))
    .filter(
      (thread) => thread.comments[0]?.artifactReview && (thread.state === "resolved") === resolved,
    )
    .map((thread) => {
      const root = thread.comments[0]
      return {
        id: thread.id,
        state: thread.state,
        file: thread.doc,
        remark: root?.remark,
        ...(root?.artifactEdits ? { edits: root.artifactEdits } : {}),
        spot: root?.spot,
        revision: root?.artifactRevision,
        addressed: root?.artifactResponse,
        files: root?.files,
      }
    })
}
