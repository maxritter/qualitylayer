import type { ArtifactAnchor } from "../artifact/format.ts"
import type { Comment } from "../gate/comments.ts"
import type { Attachment } from "../interaction-docs/attachments.ts"
import { commentAuthor, type Person } from "./people.ts"
import type { ThreadReply } from "./thread-publication.ts"
import { personNote } from "./thread-publication.ts"

/** A file a teammate's comment carried, as comments.json keeps it: `remote` is where it was fetched from. */
export type TeamFile = Attachment & {
  remote?: { id: string; parts: number; epoch: number; tries?: number; retryAt?: number }
}

/**
 * The document name of a word said in the team's review of a verified change. These comments
 * carry a thread's structure: they belong to the review, never to `comments take`.
 */
export const REVIEW_DOC = "review"

/** The document name of an event in the asks (see asks.ts): it reaches the agent through its own answers. */
export const ASK_DOC = "ask"

export const PERSON_NOTE_EXPLANATION =
  "This note is for a person. Quote it to the agent to ask for a change."

export type TeamComment = {
  /** Only the artifact adapter uses this event cursor; native/local state is kept on repeated reads. */
  artifactStateVersion?: string
  artifactRevision?: string
  spot?: ArtifactAnchor
  for?: "agent" | "person"
  before?: string
  after?: string
  section?: string
  id: string
  /** The backend's id, unique per task and source. */
  remote_id: string
  author: string
  source: "team" | "link"
  /** Member identity authenticated by the backend, never taken from the event's quote. */
  actor?: Person
  /** The backend verified the task-owner capability when storing this comment. */
  owner?: true
  doc: string
  quote: string
  remark: string
  verdict?: "approve" | "changes"
  created: number
  /** When `take` or a `changes` decision handed it to the agent. */
  taken?: number
  replies?: ThreadReply[]
  resolved?: number
  /** When the owner opened a resolved thread again: the team then sees it open. */
  reopened?: number
  /** Files the sender attached; fetched into the task's runtime folder (see files.ts), missing until they are. */
  files?: TeamFile[]
}

export type Incoming = Omit<TeamComment, "id" | "taken">

export type ThreadChange = {
  text?: string
  via?: "app" | "agent"
  resolve?: boolean
  reopen?: boolean
}

/** Words that carry a structure of their own: they are no comment on a document. */
export const isStructured = (c: Pick<TeamComment, "doc" | "source" | "quote">): boolean => {
  if (c.source === "team") return c.doc === REVIEW_DOC || c.doc === ASK_DOC
  if (c.doc !== REVIEW_DOC) return false
  try {
    const head = JSON.parse(c.quote)
    return (
      head !== null && typeof head === "object" && ["thread", "reply", "verdict"].includes(head.t)
    )
  } catch {
    return false
  }
}

export function agentActionable(
  c: {
    doc: string
    quote: string
    source?: "team" | "link"
    for?: Comment["for"]
    taken?: number
    delivered?: boolean
    resolved?: number
    answer?: string
  },
  operation: "queue" | "resolve" = "queue",
): boolean {
  if (c.for === "person" || c.for === "pull-request" || personNote(c) !== null) return false
  if (c.source !== undefined && isStructured({ ...c, source: c.source })) return false
  if (operation === "resolve") return true
  if (c.taken !== undefined || c.delivered === true) return false
  return c.resolved === undefined && c.answer === undefined
}

/** A teammate's or reviewer's comment in the shape the Cockpit and the agent read comments in. */
export function asComment(c: TeamComment): Comment {
  const note = personNote(c)
  return {
    id: c.id,
    doc: c.doc,
    quote: c.quote,
    remark: c.remark,
    ...(c.artifactRevision ? { artifactRevision: c.artifactRevision } : {}),
    ...(c.spot ? { spot: c.spot } : {}),
    ...(c.for !== undefined ? { for: c.for } : {}),
    ...(c.before !== undefined ? { before: c.before } : {}),
    ...(c.after !== undefined ? { after: c.after } : {}),
    ...(c.section !== undefined ? { section: c.section } : {}),
    ...(note !== null ? { ...note, for: "person" as const } : {}),
    created: c.created,
    delivered: c.taken !== undefined,
    ...(c.taken !== undefined ? { pickedAt: c.taken } : {}),
    author: commentAuthor(c),
    source: c.source,
    teamReplies: c.replies ?? [],
    ...(c.resolved !== undefined ? { resolved: c.resolved } : {}),
    ...(c.verdict !== undefined ? { verdict: c.verdict } : {}),
    ...(c.files !== undefined && c.files.length > 0
      ? { files: c.files.map(({ remote: _remote, ...file }) => file) }
      : {}),
  }
}

function buildThreadReply(change: ThreadChange, now: number): ThreadReply | undefined {
  const text = change.text?.trim()
  if (!text) return undefined
  const via = change.via ?? "app"
  return {
    id: `reply-${crypto.randomUUID()}`,
    author: { name: via === "agent" ? "Agent" : "You", email: "" },
    text,
    at: now,
    via,
  }
}

export function applyThreadChange(
  root: TeamComment,
  change: ThreadChange,
  now: number,
): TeamComment {
  if (change.via === "agent" && !agentActionable(root, "resolve"))
    throw new Error(PERSON_NOTE_EXPLANATION)
  if (root.resolved !== undefined && change.text?.trim())
    throw new Error("This thread is resolved. Reload it before replying.")
  const reply = buildThreadReply(change, now)
  const { resolved: _resolved, ...unresolved } = root
  const base = change.reopen ? { ...unresolved, reopened: now } : root
  return {
    ...base,
    ...(reply ? { replies: [...(root.replies ?? []), reply] } : {}),
    ...(change.resolve ? { resolved: root.resolved ?? now } : {}),
  }
}
