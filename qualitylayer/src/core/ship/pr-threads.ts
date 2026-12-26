// What reviewers say on a pull request, read and answered through `gh`'s GraphQL: the unresolved code
// threads with every comment, the comments and review texts outside them, and the author's answer
// posted under a thread. The pull request itself (finding it, opening it, its record) is
// `pull-request.ts`'s; the two only call each other, never at load.

import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import type { Task } from "../task/store.ts"
import { accessFor, heldMark, isOutside, outsideComments, readable } from "./pr-access.ts"
import { recordSeen } from "./pr-life.ts"
import {
  type PrAccess,
  type PrRemarkRow,
  type PrThreadRow,
  readHanded,
  readPullRequestRecord,
  writePullRequestRecord,
} from "./pr-record.ts"
import { pullRequestOf, run } from "./pull-request.ts"

/** An unresolved code review comment on the pull request, with the replies under it. */
export type PrThread = {
  /** GitHub's own id of the thread. */
  id: string
  path: string
  line: number | null
  comments: PrComment[]
}

export type PrComment = {
  /** GitHub's own id of the comment: the same on every read, so a reply is told from one already seen. */
  id: string
  by: string
  text: string
  /** When it was written, in ms. */
  at: number
  /** Its address on GitHub: the line it is on. */
  url: string
  /** The signed-in person wrote it. */
  mine: boolean
  /** A bot (GitHub app) wrote it. */
  bot: boolean
}

/** Words left on the pull request outside any code thread: a comment, or the text of a review. */
export type PrRemark = {
  id: string
  by: string
  text: string
  url: string
  /** When it was written, in ms. */
  at: number
  /** A bot (GitHub app) wrote it. */
  bot: boolean
}

const COMMENT_FIELDS =
  "pageInfo { hasNextPage endCursor } nodes { id author { login __typename } body createdAt url viewerDidAuthor }"

/** Comments and reviews can both be hidden on GitHub (Minimizable): a hidden one is never told. */
const REMARK_FIELDS =
  "id author { login __typename } body url createdAt viewerDidAuthor isMinimized"

/** The threads (a page of them) and, in the same call, the latest comments and review texts. */
const CONVERSATION_QUERY = `query($owner: String!, $name: String!, $number: Int!, $after: String) {
  repository(owner: $owner, name: $name) {
    pullRequest(number: $number) {
      reviewThreads(first: 100, after: $after) {
        pageInfo { hasNextPage endCursor }
        nodes {
          id isResolved isOutdated path line
          comments(first: 100) { ${COMMENT_FIELDS} }
        }
      }
      comments(last: 100) { nodes { ${REMARK_FIELDS} } }
      reviews(last: 100) { nodes { ${REMARK_FIELDS} } }
    }
  }
}`

const MORE_COMMENTS_QUERY = `query($thread: ID!, $after: String) {
  node(id: $thread) {
    ... on PullRequestReviewThread { comments(first: 100, after: $after) { ${COMMENT_FIELDS} } }
  }
}`

const REPLY_MUTATION = `mutation($thread: ID!, $body: String!) {
  addPullRequestReviewThreadReply(input: { pullRequestReviewThreadId: $thread, body: $body }) {
    comment { id }
  }
}`

type GhAuthor = { login?: string; __typename?: string } | null

/** When GitHub says something was written, in ms; 0 when it does not say. */
const timeOf = (iso: string | undefined): number => {
  const at = Date.parse(iso ?? "")
  return Number.isFinite(at) ? at : 0
}

type GhComments = {
  pageInfo?: { hasNextPage?: boolean; endCursor?: string | null }
  nodes?: {
    id: string
    author?: GhAuthor
    body: string
    createdAt?: string
    url?: string
    viewerDidAuthor?: boolean
  }[]
}

type GhThreadsPage = {
  pageInfo?: { hasNextPage?: boolean; endCursor?: string | null }
  nodes?: {
    id: string
    isResolved: boolean
    path: string
    line: number | null
    comments?: GhComments
  }[]
}

type GhRemark = {
  id: string
  author?: GhAuthor
  body?: string
  url?: string
  createdAt?: string
  isMinimized?: boolean
  viewerDidAuthor?: boolean
}

type GhPull = {
  reviewThreads?: GhThreadsPage
  comments?: { nodes?: GhRemark[] }
  reviews?: { nodes?: GhRemark[] }
}

type GhConversation = { data?: { repository?: { pullRequest?: GhPull } } }

/** What reviewers said on a pull request: its unresolved threads and the remarks outside them. */
export type PrConversation = { threads: PrThread[]; remarks: PrRemark[] }

type Variable = { name: string; value: string; raw?: boolean }

/** One GraphQL call through `gh`; null when `gh` is not there, cannot say or answered something unreadable. */
async function graphql<T>(
  ctx: Ctx,
  task: Task,
  query: string,
  variables: Variable[],
): Promise<T | null> {
  const asked = await run(ctx, task.repoRoot, [
    "gh",
    "api",
    "graphql",
    "-f",
    `query=${query}`,
    // -F types a value (a number stays a number); -f keeps it text, as a cursor must be.
    ...variables.flatMap((v) => [v.raw === true ? "-F" : "-f", `${v.name}=${v.value}`]),
  ])
  if (asked === null || asked.code !== 0) return null
  try {
    return JSON.parse(asked.stdout) as T
  } catch {
    return null
  }
}

/** A pull request address as GraphQL's owner, name and number. */
function addressOf(url: string): Variable[] | null {
  const where = url.match(/^https:\/\/[^/]+\/([^/]+)\/([^/]+)\/pull\/(\d+)/)
  if (where === null) return null
  return [
    { name: "owner", value: where[1] as string },
    { name: "name", value: where[2] as string },
    { name: "number", value: where[3] as string, raw: true },
  ]
}

const commentOf = (c: NonNullable<GhComments["nodes"]>[number]): PrComment => ({
  id: c.id,
  by: c.author?.login ?? "someone",
  text: c.body,
  at: timeOf(c.createdAt),
  url: c.url ?? "",
  mine: c.viewerDidAuthor === true,
  bot: c.author?.__typename === "Bot",
})

/** A thread as the task's `pull-request.json` keeps it: its first comment, who wrote last, and whether it is held. */
export const rowOf = (thread: PrThread, access: PrAccess = {}): PrThreadRow => {
  const last = thread.comments.at(-1)
  return {
    id: thread.id,
    path: thread.path,
    line: thread.line,
    by: thread.comments[0]?.by ?? "someone",
    text: (thread.comments[0]?.text ?? "").slice(0, 600),
    via: "github",
    url: thread.comments[0]?.url ?? "",
    latest:
      last === undefined
        ? null
        : {
            id: last.id,
            by: last.by,
            at: last.at,
            mine: last.mine,
            ...(last.bot ? { bot: true as const } : {}),
          },
    ...heldOf(thread, access),
  }
}

/** A thread with comments by people without write access is held: which comments, and who wrote the last. */
function heldOf(thread: PrThread, access: PrAccess): Partial<PrThreadRow> {
  const outside = outsideComments(thread, access)
  const last = outside.at(-1)
  return last === undefined
    ? {}
    : { outside: true, heldComments: outside.map(heldMark), heldBy: last.by }
}

/** Every comment of a thread: the page it came with, then the pages after it. */
async function commentsOf(
  ctx: Ctx,
  task: Task,
  thread: string,
  first: GhComments | undefined,
): Promise<PrComment[]> {
  const comments = (first?.nodes ?? []).map(commentOf)
  let page = first?.pageInfo
  while (page?.hasNextPage === true && typeof page.endCursor === "string") {
    const more = await graphql<{
      data?: { node?: { comments?: GhComments } | null }
    }>(ctx, task, MORE_COMMENTS_QUERY, [
      { name: "thread", value: thread },
      { name: "after", value: page.endCursor },
    ])
    const next = more?.data?.node?.comments
    if (next === undefined) break
    comments.push(...(next.nodes ?? []).map(commentOf))
    page = next.pageInfo
  }
  return comments
}

/**
 * The pull request's unresolved code comments the agent may read, when `gh` is there and signed in;
 * none otherwise. A thread with any comment by someone who cannot write to the repository is held
 * until the person hands it over (`pr-access.ts`), and is left out. A caller that already knows the address passes it, and the pull request
 * is not looked up again.
 */
export async function pullRequestThreads(
  ctx: Ctx,
  task: Task,
  known?: string,
): Promise<PrThread[]> {
  const url = known ?? (await pullRequestOf(ctx, task))?.url ?? null
  return url === null ? [] : ((await readableConversation(ctx, task, url))?.threads ?? [])
}

/**
 * What the agent may read of the pull request's conversation: a thread or a remark held for the person
 * is left out until they hand it over. Null when `gh` cannot say.
 */
export async function readableConversation(
  ctx: Ctx,
  task: Task,
  url: string,
): Promise<PrConversation | null> {
  const read = await readConversation(ctx, task, url)
  if (read === null) return null
  const record = await readPullRequestRecord(ctx, task).catch(() => null)
  const access = await accessFor(
    ctx,
    task,
    url,
    read,
    record?.url === url ? (record.access ?? {}) : {},
  )
  await keepConversation(ctx, task, url, read, access)
  return readable(read, access, await readHanded(ctx, task, url))
}

/** What was just read is what the task's `pull-request.json` holds for this open pull request. */
async function keepConversation(
  ctx: Ctx,
  task: Task,
  url: string,
  { threads, remarks }: PrConversation,
  access: PrAccess,
): Promise<void> {
  try {
    const record = await readPullRequestRecord(ctx, task)
    if (record === null || record.url !== url || record.state !== "open") return
    await writePullRequestRecord(ctx, task, {
      ...record,
      threads: threads.map((thread) => rowOf(thread, access)),
      remarks: remarks.map((remark) => remarkRowOf(remark, access)),
      access,
    })
    await recordSeen(ctx, task)
  } catch {
    // The next read of the pull request writes it again.
  }
}

/**
 * The pull request's unresolved threads, page by page, and with the first page the remarks outside
 * them: one GraphQL call for a pull request with up to a hundred threads. Null when `gh` cannot say.
 */
export async function readConversation(
  ctx: Ctx,
  task: Task,
  url: string,
): Promise<PrConversation | null> {
  const address = addressOf(url)
  if (address === null) return null
  const threads: PrThread[] = []
  let remarks: PrRemark[] | null = null
  let after: string | null = null
  do {
    const answer: GhConversation | null = await graphql<GhConversation>(
      ctx,
      task,
      CONVERSATION_QUERY,
      [...address, ...(after !== null ? [{ name: "after", value: after }] : [])],
    )
    const pull: GhPull | undefined = answer?.data?.repository?.pullRequest
    const page: GhThreadsPage | undefined = pull?.reviewThreads
    if (pull === undefined || page === undefined) break
    remarks ??= remarksOf(pull)
    threads.push(...(await unresolvedOf(ctx, task, page)))
    after = nextPage(page)
  } while (after !== null)
  return remarks === null ? null : { threads, remarks }
}

/** A page's unresolved threads, each with every comment. */
async function unresolvedOf(ctx: Ctx, task: Task, page: GhThreadsPage): Promise<PrThread[]> {
  const threads: PrThread[] = []
  for (const n of page.nodes ?? []) {
    if (n.isResolved) continue
    threads.push({
      id: n.id,
      path: n.path,
      line: n.line,
      comments: await commentsOf(ctx, task, n.id, n.comments),
    })
  }
  return threads
}

/** The cursor of the page after this one; null on the last. */
const nextPage = (page: GhThreadsPage): string | null =>
  page.pageInfo?.hasNextPage === true && typeof page.pageInfo.endCursor === "string"
    ? page.pageInfo.endCursor
    : null

/**
 * What others wrote on the pull request outside the code threads, the latest hundred of each kind:
 * comments, then the text of reviews. The signed-in person's own words, hidden comments and reviews
 * without text are left out.
 */
function remarksOf(pull: GhPull): PrRemark[] {
  return [...(pull.comments?.nodes ?? []), ...(pull.reviews?.nodes ?? [])]
    .filter((n) => n.viewerDidAuthor !== true && n.isMinimized !== true)
    .filter((n) => (n.body ?? "").trim() !== "")
    .map((n) => ({
      id: n.id,
      by: n.author?.login ?? "someone",
      text: (n.body ?? "").trim().slice(0, 600),
      url: n.url ?? "",
      at: timeOf(n.createdAt),
      bot: n.author?.__typename === "Bot",
    }))
}

/** How much of a held remark the card shows; its link opens the rest. */
const HELD_WORDS = 280

/** The remarks as the task's `pull-request.json` keeps them: who, when, whether a bot, and of a held one its first words. */
export const remarkRowOf = (remark: PrRemark, access: PrAccess = {}): PrRemarkRow => ({
  id: remark.id,
  by: remark.by,
  at: remark.at,
  ...(remark.bot ? { bot: true as const } : {}),
  ...(isOutside(remark, access)
    ? {
        outside: true as const,
        text: remark.text.slice(0, HELD_WORDS),
        url: remark.url,
        heldComments: [heldMark(remark)],
      }
    : {}),
})

/** Post the author's answer under a pull request thread; the id GitHub gave the comment, when it said. */
export async function replyToPullRequestThread(
  ctx: Ctx,
  task: Task,
  thread: string,
  body: string,
): Promise<Result<{ comment: string | null }>> {
  const posted = await run(ctx, task.repoRoot, [
    "gh",
    "api",
    "graphql",
    "-f",
    `query=${REPLY_MUTATION}`,
    "-f",
    `thread=${thread}`,
    "-f",
    `body=${body}`,
  ])
  if (posted === null || posted.code !== 0) {
    return err({
      code: "bad_args" as const,
      message: `gh could not post the answer: ${posted?.stderr.trim() || "gh is not installed"}`,
    })
  }
  try {
    const said = JSON.parse(posted.stdout) as {
      data?: { addPullRequestReviewThreadReply?: { comment?: { id?: unknown } } }
    }
    const id = said.data?.addPullRequestReviewThreadReply?.comment?.id
    return ok({ comment: typeof id === "string" ? id : null })
  } catch {
    return ok({ comment: null })
  }
}
