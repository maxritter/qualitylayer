import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { documentsFs } from "../../publication-fs.ts"
import { type ArtifactAnchor, isArtifactDoc } from "../artifact/format.ts"
import { passageBlocks, placeQuote } from "../docs/passage.ts"
import type { Task } from "../task/store.ts"
import { agentActionable, asComment, readTeamComments, takeTeam } from "../team/comments.ts"
import {
  BUILD_DOC,
  type BuildAnchor,
  type Comment,
  newId,
  readComments,
  writeComments,
} from "./comment-types.ts"

type PassageBlocks = ReturnType<typeof passageBlocks>

async function loadPassageDocuments(
  ctx: Ctx,
  task: { dir?: string; repoRoot?: string | null; runtimeDir?: string },
  docs: Iterable<string>,
): Promise<Map<string, PassageBlocks>> {
  const documents = new Map<string, PassageBlocks>()
  if (!task.dir) return documents
  for (const doc of docs) {
    if (!/^\d{2}-[a-z-]+\.md$/.test(doc)) continue
    try {
      const { repoRoot, dir, runtimeDir } = task
      const fs = repoRoot ? documentsFs(ctx, { repoRoot, dir, runtimeDir }) : ctx.fs
      documents.set(doc, passageBlocks(await fs.readFile(join(task.dir, doc))))
    } catch {
      /* A missing document leaves its passage unplaced. */
    }
  }
  return documents
}

function sectionAt(blocks: PassageBlocks, index: number | null): string | null {
  if (index === null) return null
  let section: string | null = null
  for (const block of blocks.slice(0, index + 1)) {
    if (block.level === 2 && block.heading !== undefined) section = block.heading
  }
  return section
}

/** Placement is evidence from the current document, never saved as an instruction's location. */
export async function commentPlaces<
  T extends { doc: string; quote: string; before?: string; after?: string; section?: string },
>(
  ctx: Ctx,
  task: { dir?: string; repoRoot?: string | null; runtimeDir?: string },
  comments: T[],
): Promise<(T & { where: NonNullable<Comment["where"]> })[]> {
  const quotedDocs = new Set(comments.filter((c) => c.quote !== "").map((c) => c.doc))
  const documents = await loadPassageDocuments(ctx, task, quotedDocs)
  return comments.map((comment) => {
    const blocks = documents.get(comment.doc) ?? []
    const match = placeQuote(blocks, comment)
    return {
      ...comment,
      where: {
        section: sectionAt(blocks, match.index),
        original: comment.section ?? null,
        moved: comment.quote !== "" && match.moved,
        ambiguous: match.ambiguous,
      },
    }
  })
}

/** Comments on a page that moved: those on `from` (or a page below it) now name `to`. */
export async function moveCommentDocs(
  ctx: Ctx,
  holder: Pick<Task, "runtimeDir">,
  from: string,
  to: string,
): Promise<void> {
  const current = await readComments(ctx, holder)
  const moved = (doc: string) =>
    doc === from || doc.startsWith(`${from}/`) ? to + doc.slice(from.length) : doc
  if (!current.some((c) => moved(c.doc) !== c.doc)) return
  await writeComments(
    ctx,
    holder,
    current.map((c) => ({ ...c, doc: moved(c.doc) })),
  )
}

/** Store a comment on a build item; the session hears it with its next `comments take`. */
export async function addBuildComment(
  ctx: Ctx,
  task: Pick<Task, "runtimeDir">,
  anchor: BuildAnchor,
  remark: string,
  stop?: string,
): Promise<Comment> {
  return ctx.fs.withLock(join(task.runtimeDir, "comments.lock"), async () => {
    const current = await readComments(ctx, task)
    const comment: Comment = {
      id: newId(ctx, current),
      doc: BUILD_DOC,
      quote: anchor.quote ?? "",
      remark,
      created: ctx.clock.now(),
      build: anchor,
      ...(stop ? { stop } : {}),
    }
    await writeComments(ctx, task, [...current, comment])
    return comment
  })
}

/**
 * Store a comment on an artifact. Stop drafts wait for the decision. `holder` is the task, or the
 * project's artifacts folder for an artifact outside a task.
 */
export const addArtifactComment = (
  ctx: Ctx,
  holder: Holder,
  file: string,
  remark: string,
  spot?: ArtifactAnchor,
): Promise<Comment> =>
  addPageComment(ctx, holder, file, { remark, ...(spot !== undefined ? { spot } : {}) })

type Holder = Pick<Task, "runtimeDir"> & { stop?: string }

/** The same with what came from someone else beside the person's words. */
export async function addPageComment(
  ctx: Ctx,
  holder: Holder,
  file: string,
  { spot, ...said }: Pick<Comment, "remark" | "spot" | "via" | "from_someone_else">,
): Promise<Comment> {
  return ctx.fs.withLock(join(holder.runtimeDir, "comments.lock"), async () => {
    const current = await readComments(ctx, holder)
    const comment: Comment = {
      id: newId(ctx, current),
      doc: file,
      quote: spot?.quote || spot?.section || spot?.target?.text || "",
      ...(holder.stop ? { stop: holder.stop } : {}),
      ...said,
      created: ctx.clock.now(),
      ...(spot !== undefined ? { spot } : {}),
    }
    await writeComments(ctx, holder, [...current, comment])
    return comment
  })
}

/** The person resolved a comment on an artifact: it stays, folded under Resolved. False for an unknown id. */
export async function resolveArtifactComment(
  ctx: Ctx,
  holder: Pick<Task, "runtimeDir">,
  id: string,
): Promise<boolean> {
  return ctx.fs.withLock(join(holder.runtimeDir, "comments.lock"), async () => {
    const current = await readComments(ctx, holder)
    const found = current.find((c) => c.id === id && isArtifactDoc(c.doc))
    if (found === undefined) return false
    await writeComments(
      ctx,
      holder,
      current.map((c) => (c === found ? { ...c, resolved: ctx.clock.now() } : c)),
    )
    return true
  })
}

function openArtifactRows(all: Comment[], file: string | undefined): (Comment & { n: number })[] {
  return all
    .filter(
      (c) =>
        (file === undefined ? isArtifactDoc(c.doc) : c.doc === file) &&
        c.resolved === undefined &&
        agentActionable(c, "resolve"),
    )
    .sort((a, b) => a.created - b.created)
    .map((c, index) => ({ ...c, n: index + 1 }))
}

/**
 * The open comments on one artifact, oldest first, each with its number on the artifact. Reading them
 * for the agent (`heard`) marks them delivered, so `next` no longer calls them new.
 */
export async function artifactComments(
  ctx: Ctx,
  holder: Pick<Task, "runtimeDir">,
  file: string | undefined,
  options: { heard?: boolean } = {},
): Promise<(Comment & { n: number })[]> {
  if (options.heard !== true) {
    return openArtifactRows(
      [
        ...(await readComments(ctx, holder)),
        ...(await readTeamComments(ctx, holder)).map(asComment),
      ],
      file,
    )
  }
  return ctx.fs.withLock(join(holder.runtimeDir, "comments.lock"), async () => {
    const current = await readComments(ctx, holder)
    const teamBefore = await readTeamComments(ctx, holder)
    const docs =
      file === undefined
        ? [...new Set(teamBefore.filter((c) => isArtifactDoc(c.doc)).map((c) => c.doc))]
        : [file]
    const fresh = new Set((await takeTeam(ctx, holder, docs)).map((c) => c.id))
    const remote = (await readTeamComments(ctx, holder)).map((c) =>
      asComment(fresh.has(c.id) ? { ...c, taken: undefined } : c),
    )
    const open = openArtifactRows(
      [...current.filter((c) => !c.stop || (c.delivered && !c.answer)), ...remote],
      file,
    )
    if (open.some((c) => c.delivered !== true)) {
      const ids = new Set(open.map((c) => c.id))
      await writeComments(
        ctx,
        holder,
        current.map((c) => (ids.has(c.id) ? { ...c, delivered: true } : c)),
      )
    }
    return open
  })
}
