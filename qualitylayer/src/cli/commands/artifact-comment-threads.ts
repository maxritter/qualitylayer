// `artifact comments <name> --resolved`, `reopen <id>` and `reply <id>`: the App's threads.

import {
  addArtifactThread,
  artifactThreads,
  setArtifactThreadState,
} from "../../core/artifact/feedback.ts"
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
  const threads = await artifactThreads(ctx, commentsHolder(ctx, home), page.file)
  const resolved = threads.filter((thread) => thread.state === "resolved")
  return ok({ artifact: entry.name, file: page.file, resolved: resolved.map(threadRow) })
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
    const changed = reopen
      ? await setArtifactThreadState(ctx, holder, page.file, thread.id, true)
      : await addArtifactThread(ctx, holder, page.file, { remark: words, thread: thread.id })
    return ok({ artifact: entry.name, thread: threadRow(changed) })
  } catch (cause) {
    return failure(cause)
  }
}
