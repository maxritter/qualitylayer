import type { CommentThread } from "../../interaction/contracts.ts"
import { type ArtifactAnchor, isArtifactDoc } from "../artifact/format.ts"
import { type Comment, helperDoc } from "../gate/comments.ts"
import type { Task } from "../task/store.ts"
import type { Attachment, Incoming } from "./attachments.ts"

export type ThreadInput = {
  for?: "agent" | "person"
  doc: string
  quote: string
  before?: string
  after?: string
  section?: string
  remark: string
  item?: string
  pin?: string
  thread?: string
  spot?: ArtifactAnchor
  artifactRevision?: string
  /** The stop that waits for the person: its agent reads the comment there. */
  stop?: string
  /** Files to keep with the comment; checked before anything is saved. */
  files?: Incoming[]
}

const CONTEXT_KEYS = ["before", "after", "section"] as const

function commentReplies(comment: Comment): CommentThread["replies"] {
  if (comment.teamReplies) return comment.teamReplies
  if (comment.answer === undefined) return []
  return [
    {
      id: `${comment.id}:answer`,
      author: { name: "Agent", email: "" },
      text: comment.answer,
      at: comment.answered ?? comment.created,
      via: "agent" as const,
      ...(comment.answeredBy === "helper" ? { helper: comment.answeredHelper ?? "" } : {}),
    },
  ]
}

function threadDelivery(root: Comment, stage?: Task["stage"]): CommentThread["delivery"] {
  const isImmediate =
    root.source !== undefined ||
    root.build !== undefined ||
    root.doc === "build" ||
    isArtifactDoc(root.doc)
  if (isImmediate) return "immediate"
  return stage === "implement" || stage === "verify" ? "saved" : "with-approval"
}

export function buildCommentThread(
  id: string,
  rows: Comment[],
  stage?: Task["stage"],
): CommentThread | null {
  const root = rows[0]
  if (root === undefined) return null
  const isResolved = rows.every((c) => c.resolved !== undefined || c.thread?.state === "resolved")
  return {
    id,
    doc: root.doc,
    item: root.item ?? null,
    quote: root.quote,
    state: isResolved ? "resolved" : "open",
    comments: rows,
    replies: rows.flatMap(commentReplies),
    delivery: threadDelivery(root, stage),
  }
}

export function needsAgentHandling(comment: Comment): boolean {
  if (!helperDoc(comment.doc)) return false
  if (comment.answer !== undefined || comment.resolved !== undefined) return false
  return comment.for !== "person" && comment.source === undefined
}

function inheritedContext(
  root: CommentThread | undefined,
  input: ThreadInput,
): Pick<Comment, "before" | "after" | "section"> {
  const source = root?.comments[0] ?? input
  const entries = CONTEXT_KEYS.flatMap((key) => {
    const value = source[key]
    return value === undefined ? [] : [[key, value] as const]
  })
  return Object.fromEntries(entries)
}

export function buildLocalComment(params: {
  id: string
  thread: string
  input: ThreadInput
  root: CommentThread | undefined
  saved: Attachment[]
  now: number
}): Comment {
  const { id, thread, input, root, saved, now } = params
  const rootComment = root?.comments[0]
  const recipient = root ? rootComment?.for : input.for
  const spot = rootComment?.spot ?? input.spot
  const artifactRevision = rootComment?.artifactRevision ?? input.artifactRevision
  return {
    id,
    doc: input.doc,
    quote: root?.quote ?? input.quote,
    ...inheritedContext(root, input),
    remark: input.remark.trim(),
    ...(recipient !== undefined ? { for: recipient } : {}),
    created: now,
    thread: { id: thread, state: "open" },
    ...(input.item ? { item: input.item } : {}),
    ...(input.pin ? { pin: input.pin } : {}),
    ...(input.stop ? { stop: input.stop } : {}),
    ...(spot !== undefined ? { spot } : {}),
    ...(artifactRevision !== undefined ? { artifactRevision } : {}),
    ...(saved.length > 0 ? { files: saved } : {}),
  }
}
