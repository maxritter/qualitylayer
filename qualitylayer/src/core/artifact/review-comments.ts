import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { type Comment, readComments, writeComments } from "../gate/comment-types.ts"
import { attachmentDir, type Incoming, saveAttachments } from "../interaction-docs/attachments.ts"
import { buildLocalComment } from "../interaction-docs/thread-build.ts"
import { threadsOf } from "../interaction-docs/threads.ts"
import type { ArtifactAnchor } from "./format.ts"
import { reviewHolder, sameArtifact } from "./review-holder.ts"
import type { ArtifactHome } from "./store.ts"
import { checkedPath, safeArtifactPath } from "./workspace.ts"
import { type ArtifactHistory, artifactHistory, keepArtifactRevision } from "./workspace-history.ts"

export async function reviewThreads(ctx: Ctx, home: ArtifactHome, file: string) {
  const holder = await reviewHolder(ctx, home)
  return threadsOf(
    (await readComments(ctx, holder)).filter(
      (comment) => comment.artifactReviewTrash === undefined && sameArtifact(file, comment.doc),
    ),
  )
}

type ReviewRequest = {
  id: string
  remark: string
  revision: string
  spot: ArtifactAnchor
  edits?: string
  delivered: boolean
}

async function saveReviewFiles(
  ctx: Ctx,
  holder: { runtimeDir: string },
  key: string,
  files: Incoming[],
  prior?: Comment,
) {
  if (!files.length) return []
  const attachmentKey = prior?.files?.length ? `${key}-${crypto.randomUUID()}` : key
  await safeArtifactPath(ctx, ctx.home, attachmentDir(holder, attachmentKey))
  return saveAttachments(ctx, holder, attachmentKey, files, { allowAnyType: true })
}

export async function recordArtifactRequest(
  ctx: Ctx,
  home: ArtifactHome,
  file: string,
  { id, remark, revision, spot, edits, delivered }: ReviewRequest,
  files: Incoming[],
) {
  const holder = await reviewHolder(ctx, home)
  const key = `c-${id}`
  return ctx.fs.withLock(join(holder.runtimeDir, "comments.lock"), async () => {
    if (home.scope === "project" && !(await ctx.fs.exists(await checkedPath(ctx, home, file))))
      throw new Error("This artifact was deleted. Open the artifact before commenting.")
    const rows = await readComments(ctx, holder)
    const prior = rows.find((row) => row.id === key)
    if (prior?.artifactReviewTrash !== undefined)
      throw new Error("This comment belongs to a deleted draft.")
    if (prior && prior.doc !== file)
      throw new Error("This request already belongs to another page.")
    const source = prior?.artifactRevision ?? revision
    const saved = await saveReviewFiles(ctx, holder, key, files, prior)
    const fresh = buildLocalComment({
      id: key,
      thread: key,
      now: ctx.clock.now(),
      root: undefined,
      saved,
      input: {
        doc: file,
        quote: spot.quote ?? spot.section ?? "",
        remark,
        artifactRevision: source,
        spot,
      },
    })
    const comment: Comment = {
      ...fresh,
      ...prior,
      remark: fresh.remark,
      spot,
      delivered,
      artifactRevision: source,
      artifactReview: true,
      artifactEdits: edits,
      ...(saved.length ? { files: saved } : {}),
    }
    await writeComments(
      ctx,
      holder,
      prior ? rows.map((row) => (row === prior ? comment : row)) : [...rows, comment],
    )
    return reviewThread(comment)
  })
}

function reviewThread(row: Comment) {
  const thread = threadsOf([row])[0]
  if (!thread) throw new Error("This comment is no longer on the artifact.")
  return thread
}

function reviewState(row: Comment, open: boolean, at: number): Comment {
  const id = row.id
  if (!open) return { ...row, resolved: at, thread: { id, state: "resolved" } }
  const {
    resolved: _resolved,
    artifactResponse,
    answer: _answer,
    answered: _answered,
    answeredBy: _answeredBy,
    answeredHelper: _answeredHelper,
    helperNote: _helperNote,
    noAnswer: _noAnswer,
    pickedAt: _pickedAt,
    ...rest
  } = row
  return {
    ...rest,
    thread: { id, state: "open" },
    delivered: false,
    ...(artifactResponse ? { artifactResponse: { ...artifactResponse, reopened: true } } : {}),
  }
}

export async function setArtifactRequestState(
  ctx: Ctx,
  home: ArtifactHome,
  file: string,
  id: string,
  open: boolean,
) {
  const holder = await reviewHolder(ctx, home)
  return ctx.fs.withLock(join(holder.runtimeDir, "comments.lock"), async () => {
    const rows = await readComments(ctx, holder)
    const prior = rows.find(
      (row) =>
        row.id === id && row.artifactReviewTrash === undefined && sameArtifact(file, row.doc),
    )
    if (!prior) throw new Error("This comment is no longer on the artifact.")
    const next = reviewState(prior, open, ctx.clock.now())
    await writeComments(
      ctx,
      holder,
      rows.map((row) => (row === prior ? next : row)),
    )
    return reviewThread(next)
  })
}

const everyKept = ({ versions, revisions }: ArtifactHistory) => [...versions, ...revisions]

/** An agent links a saved page and a note. The request keeps the reviewer's state. */
export async function addressArtifactRequest(
  ctx: Ctx,
  home: ArtifactHome,
  file: string,
  { id, revision, note }: { id: string; revision: string; note: string },
) {
  const history = await artifactHistory(ctx, home, file)
  if (!history.ok) throw new Error(history.error.message)
  if (
    history.data.current?.revision === revision &&
    !everyKept(history.data).some((row) => row.revision === revision)
  ) {
    const kept = await keepArtifactRevision(ctx, home, file)
    if (!kept.ok) throw new Error(kept.error.message)
  }
  const updated = await artifactHistory(ctx, home, file)
  if (!updated.ok) throw new Error(updated.error.message)
  const saved = everyKept(updated.data).find((r) => r.id === revision || r.revision === revision)
  if (!saved) throw new Error("Use a saved revision from this page's artifact history.")
  const holder = await reviewHolder(ctx, home)
  return ctx.fs.withLock(join(holder.runtimeDir, "comments.lock"), async () => {
    const rows = await readComments(ctx, holder)
    const root = rows.find(
      (c) => c.id === id && c.doc === file && c.artifactReviewTrash === undefined,
    )
    if (!root || root.resolved !== undefined || root.thread?.state !== "open")
      throw new Error("Only an outstanding comment on this page can be marked addressed.")
    const artifactResponse = { id: saved.id, revision: saved.revision, note }
    await writeComments(
      ctx,
      holder,
      rows.map((c) =>
        c === root
          ? { ...c, artifactResponse, answer: note, answered: ctx.clock.now(), delivered: true }
          : c,
      ),
    )
    return artifactResponse
  })
}
