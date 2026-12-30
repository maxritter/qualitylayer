// `qualitylayer artifact comments` subcommand (list, add, resolve).

import { basename } from "node:path"
import { commentHealth } from "../../core/artifact/agent-context.ts"
import { type ArtifactFile, type ArtifactHome, commentsHolder } from "../../core/artifact/store.ts"
import { isOpenDelivered } from "../../core/gate/comment-resolve.ts"
import { artifactComments, resolveComments } from "../../core/gate/comments.ts"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { packFolderPage } from "../../server/artifact-pack.ts"
import { findChrome } from "../../server/render.ts"
import {
  addressCommentSub,
  resolvedCommentsSub,
  reviewCommentRows,
  threadCommentSub,
} from "./artifact-comment-threads.ts"
import { addTypedArtifactComment } from "./artifact-comments.ts"
import {
  type ArtifactFlags,
  badArgs,
  closedTask,
  locateArtifact,
  pageOf,
  type Where,
} from "./artifact-shared.ts"
import { shotCmd } from "./artifact-shot.ts"
import { answerIn, unanswered } from "./comment-answer.ts"

async function addCommentSub(
  ctx: Ctx,
  at: Where,
  home: ArtifactHome,
  page: ArtifactFile,
  input: { name: string; rest: string[]; flags: ArtifactFlags },
): Promise<Result<unknown>> {
  const { name, rest, flags } = input
  if (
    rest.length !== 1 ||
    Object.keys(flags).some((key) => !["project", "page", "section", "asked"].includes(key))
  )
    return badArgs(
      'usage: qualitylayer artifact comments add <name> [--task <slug>] [--page <page>] [--section <id>] --asked "<the person\'s words>"',
    )
  let html = await ctx.fs.readFile(page.path)
  if (/<script\b/i.test(html) && findChrome((n) => ctx.env.get(n)) !== null) {
    const shot = await shotCmd(ctx, at, name, flags, {
      onRendered: (rendered) => {
        html = rendered
      },
    })
    if (!shot.ok) return shot
  }
  return addTypedArtifactComment(ctx, home, page, html, flags)
}

async function resolveCommentSub(
  ctx: Ctx,
  home: ArtifactHome,
  entry: ArtifactFile,
  page: ArtifactFile,
  input: { rest: string[]; flags: ArtifactFlags },
): Promise<Result<unknown>> {
  const { rest, flags } = input
  const asked = rest.slice(1)
  if (asked.length === 0)
    return err({
      code: "bad_args",
      message: `usage: qualitylayer artifact comments ${entry.name} resolve <id…|all> [--answer "<one line>"]`,
    })
  const holder = commentsHolder(ctx, home)
  const open = await artifactComments(ctx, holder, page.file)
  const ids = asked.includes("all") ? open.filter(isOpenDelivered).map((c) => c.id) : asked
  const answer = answerIn(flags.answer)
  const missing = answer === undefined ? unanswered(open, ids) : null
  if (missing !== null) return missing
  const known = new Set(open.filter((c) => c.answer === undefined).map((c) => c.id))
  const resolved = await resolveComments(
    ctx,
    holder,
    ids.filter((id) => known.has(id)),
    answer,
  )
  return ok({
    artifact: entry.name,
    resolved: resolved.resolved,
    unknown: ids.filter((id) => !known.has(id)),
  })
}

type Health = Awaited<ReturnType<typeof commentHealth>>
type OpenComment = Awaited<ReturnType<typeof artifactComments>>[number]

/** What the agent should know when a comment was written about a page that has changed since. */
function staleNotes(health: Health): string {
  const stale = [...health.values()]
  const missingNote = stale.some((s) => s.anchor === "missing")
    ? ` A comment with anchor "missing" names a section that is no longer on the page: ask the person what they meant before you change a different part.`
    : ""
  const earlierNote = stale.some((s) => s.written === "earlier")
    ? ` A comment with written "earlier" was made on an older version of the page: check it still applies before acting on it.`
    : ""
  return missingNote + earlierNote
}

const spotRow = ({ x, y, section }: NonNullable<OpenComment["spot"]>) => ({
  spot: { x, y },
  ...(section !== undefined ? { section } : {}),
})

const commentRow = (c: OpenComment, health: Health) => ({
  id: c.id,
  n: c.n,
  new: c.delivered !== true,
  remark: c.remark,
  ...(c.spot !== undefined ? spotRow(c.spot) : {}),
  ...(c.author !== undefined ? { author: c.author } : {}),
  created: c.created,
  ...(c.answer !== undefined ? { answer: c.answer } : {}),
  ...health.get(c.id),
})

async function listCommentsSub(
  ctx: Ctx,
  home: ArtifactHome,
  entry: ArtifactFile,
  page: ArtifactFile,
): Promise<Result<unknown>> {
  const holder = commentsHolder(ctx, home)
  const open =
    home.scope === "task"
      ? (await artifactComments(ctx, holder, page.file, { heard: true })).filter(
          (comment) => !comment.artifactReview,
        )
      : []
  const review = await reviewCommentRows(ctx, home, page.file)
  // A reply to `--task <slug>` repeats it, so the next command reaches the same task's comments.
  const taskFlag = ctx.invocationTask === undefined ? "" : ` --task ${ctx.invocationTask}`
  const resolveWith =
    home.scope === "task"
      ? `qualitylayer comments resolve <id> --answer "<one line on what changed>"${taskFlag}`
      : `qualitylayer artifact comments ${entry.name} resolve <id> --answer "<one line on what changed>"`
  // A comment whose section left the page, or that was written against an older revision, says so.
  const health = await commentHealth(ctx, home, page, open, async () => {
    const packed =
      page.folder === undefined ? null : await packFolderPage(page.folder.dir, basename(page.path))
    return packed?.ok ? packed.data.html : ctx.fs.readFile(page.path)
  })
  return ok({
    artifact: entry.name,
    file: page.file,
    path: page.path,
    comments: [...open.map((c) => commentRow(c, health)), ...review],
    ...(review.some((c) => !c.addressed || c.addressed.reopened)
      ? {
          review_with: `After saving a revision, run qualitylayer artifact comments ${entry.name} address <id> --revision <saved revision> --note "<what changed>"${taskFlag}. Use --page for a request on a different page. The reviewer resolves the request.`,
        }
      : {}),
    ...(open.some((c) => c.answer === undefined)
      ? {
          then_do:
            `Each comment is about the spot it names (page pixels at 100 %, in its section). Change ${entry.path} for it, ` +
            `run qualitylayer artifact show ${entry.name} --changed "<what changed>"${taskFlag}, then answer each unanswered comment: ${resolveWith}.` +
            staleNotes(health),
        }
      : {}),
  })
}

async function dispatchCommentSub(
  ctx: Ctx,
  at: Where,
  home: ArtifactHome,
  entry: ArtifactFile,
  input: { page: ArtifactFile; name: string; rest: string[]; flags: ArtifactFlags },
): Promise<Result<unknown>> {
  const { page, name, rest, flags } = input
  const list = () =>
    flags.resolved === true
      ? resolvedCommentsSub(ctx, home, entry, page)
      : listCommentsSub(ctx, home, entry, page)
  const thread = () => threadCommentSub(ctx, home, entry, page, { rest, flags })
  const actions: Record<string, () => Promise<Result<unknown>>> = {
    list,
    address: () => addressCommentSub(ctx, home, entry, page, { rest, flags }),
    add: () => addCommentSub(ctx, at, home, page, { name, rest, flags }),
    resolve: () => resolveCommentSub(ctx, home, entry, page, { rest, flags }),
    reopen: thread,
    reply: thread,
  }
  const [action = "list"] = rest
  const run = Object.hasOwn(actions, action) ? actions[action] : undefined
  return run ? run() : badArgs(`Unknown artifact comments action "${action}"`)
}

export async function artifactCommentsCmd(
  ctx: Ctx,
  at: Where,
  name: string,
  rest: string[],
  flags: ArtifactFlags,
): Promise<Result<unknown>> {
  const found = await locateArtifact(ctx, at, name, flags.project === true)
  if (!found.ok) return found
  const { home, entry } = found.data
  const action = rest[0] ?? "list"
  if (home.scope === "project" && !["list", "address"].includes(action))
    return badArgs("Use the artifact's Comments panel to resolve or reopen requests.")
  const mutating = ["add", "resolve", "reopen", "reply", "address"].includes(action)
  if (home.scope === "task" && at.task !== null && mutating && (await closedTask(ctx, at.task)))
    return badArgs("This task is closed; its artifacts are read-only")
  const selected = pageOf(entry, flags.page)
  if (!selected.ok) return selected
  return dispatchCommentSub(ctx, at, home, entry, { page: selected.data, name, rest, flags })
}
