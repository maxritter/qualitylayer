import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { type ArtifactAnchor, isArtifactDoc } from "../artifact/format.ts"
import { helperDoc } from "../comment-handling.ts"
import type { Attachment } from "../interaction-docs/attachments.ts"
import { ANSWER_KINDS, type AnswerKind } from "../items.ts"
import type { RuntimeAttachment } from "../records/contract.ts"
import {
  currentAnswerViews,
  currentTaskRecordOwner,
  refuseLegacyAnnotationWrite,
  retiredArtifactAnnotations,
} from "../task/answer-migration.ts"
import type { Task } from "../task/store.ts"
import { agentActionable } from "../team/comments.ts"
import type { ThreadReply } from "../team/thread-publication.ts"

export { helperDoc, isArtifactDoc }

/** The kinds of item in the build view a comment can be about. */
export const BUILD_KINDS = ["slice", "task", "picture", "diff", "run", "deviation"] as const
export type BuildKind = (typeof BUILD_KINDS)[number]

/**
 * What a comment on the build is about: a slice, a task, a picture, a subagent at
 * work, or a line of the diff (the file, the line and the line's text, so a later commit that moves
 * the line does not lose it). Several lines end at `end`; `side` says that they are the removed ones.
 */
export type BuildAnchor = {
  kind: BuildKind
  id: string
  quote?: string
  line?: number
  end?: number
  side?: "old"
}

/** The document name of a comment on the build view, which is no document. */
export const BUILD_DOC = "build"

export type DiffAnchor = { file: string; side: "old" | "new"; line: number; stamp?: string }

/** What a comment on a line of the change asks for. */
export type ReviewAsk = "question" | "change" | "replace"

export type Comment = {
  authorityDigest?: string
  recordAttachments?: RuntimeAttachment[]
  /** `pull-request`: left open on a line at the final approval, so a note there and no work (ship/pr-notes.ts). */
  for?: "agent" | "person" | "pull-request"
  originQuestion?: { id: string; number: number; pick: string; receipt: string }
  /** A per-item answer reaches the agent before the step's approval. */
  immediate?: true
  id: string
  /** Document the comment is about, e.g. "01-plan.md" or "final". */
  doc: string
  /** The quoted passage; empty for a general remark. */
  quote: string
  before?: string
  after?: string
  section?: string
  ambiguous?: boolean
  where?: { section: string | null; original: string | null; moved: boolean; ambiguous: boolean }
  /** The artifacts it was on before each join, the newest last: their ids, and the page it named there. */
  artifactFrom?: { of: string; doc: string }[]
  remark: string
  /** What came with it from someone else, already quoted: a proposal its remark asks to check. */
  from_someone_else?: string
  created: number
  /** A comment on the diff at the final approval: the file, the side and the line it is on. */
  anchor?: DiffAnchor
  /**
   * What a comment on the diff asks for (the Review workspace): a question the agent answers at once
   * without changing code, a change that goes with the decision, or exact replacement lines.
   */
  ask?: ReviewAsk
  /** The lines a `replace` comment puts in place of the ones it is on. */
  replace?: string
  /** Who took a question on the change: the session waiting for the person's review, or a fresh helper after it. */
  answeredBy?: "session" | "helper"
  /** Which helper answered (its model's name, "Sonnet 5.6"), so the reply is signed by it, not by the agent. */
  answeredHelper?: string
  /** Why a question on the change has no answer: neither the session nor the helper gave one. */
  noAnswer?: string
  /** What a helper wrote about a change a comment asks for: the agent still applies it. */
  helperNote?: string
  /** The person asked for a helper now ("Answer now"): it goes at once, whoever holds it. */
  helperNow?: number
  /** The agent changed the document for this comment. */
  changed?: true
  /** The pull request a comment left open at the approval went to as a note (ship/pr-notes.ts). */
  prNote?: string
  /** A comment on an item of the build view: what it is about. */
  build?: BuildAnchor
  /** The id of the item (core/items.ts) this is about: its anchor. */
  item?: string
  /** An answer to that item (Agree, Fix it, …); without it, a free comment on the item. */
  kind?: AnswerKind
  /** Where it was given when it was not in the App: "chat", the agent's own window or a command. */
  via?: "chat"
  /** The item's digest when the answer was given: a later change shows the item as updated. */
  seen?: string
  /** Where on the item's diagram this is pinned: `node:flowFor`, `edge:A>B` (see reader/diagram-pins.ts). */
  pin?: string
  /** What the build session wrote back when it handled the comment. */
  answer?: string
  answered?: number
  teamReplies?: ThreadReply[]
  /** A draft for this stop. Only the decision releases it, except for Plan feedback. */
  stop?: string
  /** The gate or factory attempt that took it, independent of later page and code versions. */
  round?: { id: string; decision: "approved" | "changes" }
  /** Handed to the agent, either while working or with a decision. */
  delivered?: boolean
  /** When the build picked it up. */
  pickedAt?: number
  /** Only on what the team or a link reviewer said: who, where from, and their verdict. */
  author?: string
  source?: "team" | "link"
  verdict?: "approve" | "changes"
  /** A message of one of the team's review threads on the change (Review): which thread, and where it stands. */
  thread?: { id: string; state: "open" | "resolved" }
  /** A comment on a spot of an artifact (`doc` is the artifact's file): where it is pinned. */
  spot?: ArtifactAnchor
  /** Exact source the person was viewing; never inferred from a later file timestamp. */
  artifactRevision?: string
  artifactReview?: true
  artifactReviewTrash?: string
  artifactEdits?: string
  /** The saved source that addresses the request, still awaiting the reviewer. */
  artifactResponse?: { id: string; revision: string; note: string; reopened?: true }
  /** The person resolved this comment on an artifact: it folds under Resolved. */
  resolved?: number
  /** Files the person attached: images, PDFs and text the agent opens by their path. */
  files?: Attachment[]
}

export type CommentInput = {
  id?: string
  doc?: string
  quote?: string
  before?: string
  after?: string
  section?: string
  remark: string
  anchor?: DiffAnchor
  ask?: ReviewAsk
  replace?: string
  item?: string
  kind?: AnswerKind
  seen?: string
  pin?: string
}

export const ANSWER =
  '`qualitylayer comments resolve <id> --answer "<what changed, or why nothing had to>"`'
/** A request on an artifact ends with an answer the person can read beside it. */
export const ANSWER_EACH = `Do what it asks, then answer each with ${ANSWER}.`

export const COMMENT_PLACEMENT_THEN_DO =
  "Use spot for a page and anchor or build for code. Apply a document passage comment only where it uniquely matches. If where.section is null for a quoted passage, reply naming where.original and ask the person to point again; change nothing on a guess."

/** What the agent does with the person's questions on the change while the final review waits. */
export const REVIEW_QUESTIONS_THEN_DO =
  'The person asked about lines of the change: answer each in `comments` with `qualitylayer comments resolve <id> --answer "<your answer>"` (the App shows it under the line); a question changes no code.'

/** The answer kinds a draft may carry (core/items.ts holds the one list); anything else from untrusted input is dropped. */
const KNOWN_KINDS: ReadonlySet<string> = new Set(ANSWER_KINDS)

export function commentsPath(task: Pick<Task, "runtimeDir">): string {
  return join(task.runtimeDir, "comments.json")
}

export async function readComments(ctx: Ctx, task: Pick<Task, "runtimeDir">): Promise<Comment[]> {
  if (await retiredArtifactAnnotations(ctx, task)) return []
  const owner = await currentTaskRecordOwner(ctx, task)
  if (owner) return currentAnswerViews(ctx, owner)
  const path = commentsPath(task)
  if (!(await ctx.fs.exists(path))) return []
  try {
    const parsed = JSON.parse(await ctx.fs.readFile(path)) as unknown
    return Array.isArray(parsed) ? (parsed as Comment[]) : []
  } catch {
    return []
  }
}

export async function writeComments(
  ctx: Ctx,
  task: Pick<Task, "runtimeDir">,
  comments: Comment[],
): Promise<void> {
  await refuseLegacyAnnotationWrite(ctx, task)
  await ctx.fs.mkdir(task.runtimeDir)
  await ctx.fs.atomicWrite(commentsPath(task), `${JSON.stringify(comments, null, 2)}\n`)
}

export function newId(ctx: Ctx, existing: Comment[]): string {
  let n = existing.length + 1
  const taken = new Set(existing.map((c) => c.id))
  const suffix = (ctx.clock.now() % 100000).toString(36)
  while (taken.has(`c${n}-${suffix}`)) n++
  return `c${n}-${suffix}`
}

/** A well-formed review ask from untrusted input, or undefined (a plain change). */
export function reviewAsk(value: unknown): ReviewAsk | undefined {
  return value === "question" || value === "change" || value === "replace" ? value : undefined
}

/** A well-formed answer kind from untrusted input, or undefined. */
export function answerKind(value: unknown): AnswerKind | undefined {
  return typeof value === "string" && KNOWN_KINDS.has(value) ? (value as AnswerKind) : undefined
}

const isValidStamp = (stamp: unknown): stamp is string | undefined =>
  stamp === undefined || (typeof stamp === "string" && /^[a-f0-9]{64}$/.test(stamp))

/** A well-formed anchor from untrusted input, or undefined. */
export function diffAnchor(value: unknown): DiffAnchor | undefined {
  if (typeof value !== "object" || value === null) return undefined
  const { file, side, line, stamp } = value as Record<string, unknown>
  const validFile = typeof file === "string" && file !== "" && file.length <= 1000
  const validSide = side === "old" || side === "new"
  const validLine = typeof line === "number" && Number.isInteger(line) && line >= 0
  if (!validFile || !validSide || !validLine || !isValidStamp(stamp)) return undefined
  return { file, side, line, ...(typeof stamp === "string" ? { stamp } : {}) }
}

/** A well-formed build anchor from untrusted input, or undefined. */
export function buildAnchor(value: unknown): BuildAnchor | undefined {
  if (typeof value !== "object" || value === null) return undefined
  const { kind, id, quote, line, end, side } = value as Record<string, unknown>
  const last = typeof line === "number" && typeof end === "number" && end > line ? end : undefined
  if (!(BUILD_KINDS as readonly unknown[]).includes(kind)) return undefined
  if (typeof id !== "string" || id === "" || id.length > 1000) return undefined
  return {
    kind: kind as BuildKind,
    id,
    ...(typeof quote === "string" && quote !== "" ? { quote: quote.slice(0, 2000) } : {}),
    ...(typeof line === "number" && Number.isInteger(line) && line >= 0 ? { line } : {}),
    ...(last !== undefined && Number.isInteger(last) ? { end: last } : {}),
    ...(side === "old" ? { side } : {}),
  }
}

/** The line of the code a comment is on, wherever it was written; null for any other comment. */
export function codeLine({ anchor, build }: Pick<Comment, "anchor" | "build">): DiffAnchor | null {
  if (anchor !== undefined) return anchor
  if (build?.kind !== "diff" || build.line === undefined) return null
  return { file: build.id, side: build.side ?? "new", line: build.end ?? build.line }
}

const isUnansweredOwn = (c: Comment): boolean =>
  c.source === undefined && c.answer === undefined && c.resolved === undefined

const isPlainPassageComment = (c: Comment): boolean =>
  c.kind === undefined && !c.immediate && c.build === undefined

/**
 * The person's comment on a planning document or an artifact that still needs the agent: nobody answered, resolved,
 * or noted it, and no helper failed it. The session reads it at its next reply; if it does not, a helper.
 */
export function openDocComment(c: Comment): boolean {
  if (c.stop || !agentActionable(c, "resolve") || !helperDoc(c.doc)) return false
  if (!isPlainPassageComment(c) || !isUnansweredOwn(c)) return false
  return c.ask === undefined && c.noAnswer === undefined && c.helperNote === undefined
}

/**
 * A person's question on a line of the change that still waits for its answer: one a teammate asked
 * keeps the team's route, one that ended without an answer waits for Ask again.
 */
export function openReviewQuestion(c: Comment): boolean {
  // Still open while the session or the helper holds it: "resolve" leaves delivered ones in.
  if (c.stop || !agentActionable(c, "resolve") || c.doc !== "final") return false
  if (c.ask !== "question" || c.anchor === undefined) return false
  return isUnansweredOwn(c) && c.noAnswer === undefined
}

/** What the helper worker still owes an answer: a question on the change or a comment on a document. */
export const helperOpen = (c: Comment): boolean => openReviewQuestion(c) || openDocComment(c)
