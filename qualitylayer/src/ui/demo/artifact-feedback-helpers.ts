// Pure state and timer helpers for the demo's local artifact feedback (artifact-feedback.ts).

import { folderArtifactOf } from "../../core/artifact/format.ts"
import { threadHandling } from "../../core/comment-handling.ts"
import type { CommentThread } from "../../interaction/contracts.ts"
import type { ArtifactFeedbackAddress, ArtifactFeedbackPost } from "../artifact/feedback-api.ts"
import { ME } from "./person.ts"

/** Bounds on what the demo keeps; the oldest entries go first. */
export const CAPS = { threads: 50, replies: 50, artifacts: 20 } as const
const MAX_TEXT = 4000
/** The real helper waits 90 s for the agent; the demo's waits a little. */
export const DEMO_PICK_MS = 12_000

/** What the App knows of a local artifact: its title, every page and its source revision. */
export type DemoLocalSource = { title: string; pages: string[]; revision: string }

export const clone = <T>(value: T): T => structuredClone(value)
function artifactKey(file: string) {
  const folder = folderArtifactOf(file)
  return folder ? `${folder.root}/${folder.name}` : file
}

const keyOf = (address: ArtifactFeedbackAddress) =>
  `${address.scope}\0${address.id}\0${address.file}`
const trimmed = (text: unknown) => (typeof text === "string" ? text.trim() : "")
const isHtmlPath = (value: unknown): value is string =>
  typeof value === "string" && /\.html?$/i.test(value)
const dropOldest = <T>(rows: T[], cap: number) => {
  if (rows.length > cap) rows.splice(0, rows.length - cap)
}

function fingerprint(seed: string): string {
  let out = ""
  for (let salt = 1; salt <= 8; salt++) {
    let hash = 0x811c9dc5 ^ (salt * 0x9e3779b1)
    for (let index = 0; index < seed.length; index++)
      hash = Math.imul(hash ^ seed.charCodeAt(index), 0x01000193)
    out += (hash >>> 0).toString(16).padStart(8, "0")
  }
  return out
}

/** A title for a local artifact from its file: the folder of an index page, else the file's name. */
function titleOf(file: string): string {
  const parts = file.split("/")
  const stem = (parts.at(-1) ?? file).replace(/\.html?$/i, "")
  const name = (stem === "index" ? (parts.at(-2) ?? stem) : stem).replace(/[-_]+/g, " ").trim()
  return name === "" ? "Artifact" : `${name.charAt(0).toUpperCase()}${name.slice(1)}`
}

export function checkAddress(address: ArtifactFeedbackAddress): void {
  const validScope = address?.scope === "task" || address?.scope === "project"
  const validTarget = trimmed(address?.id) !== "" && isHtmlPath(address?.file)
  if (!validScope || !validTarget) throw new Error(`Demo: no artifact ${JSON.stringify(address)}`)
}

function isValidSource(found: DemoLocalSource | undefined, pages: string[]): boolean {
  const validMeta = typeof found?.title === "string" && typeof found.revision === "string"
  const validPages = pages.length > 0 && pages.length <= 50 && pages.every(isHtmlPath)
  return validMeta && found.revision !== "" && validPages
}

export async function resolveLocalSource(
  address: ArtifactFeedbackAddress,
  localSource?: (address: ArtifactFeedbackAddress) => Promise<DemoLocalSource>,
): Promise<DemoLocalSource> {
  checkAddress(address)
  if (localSource) {
    const found = await localSource(address)
    const pages = Array.isArray(found?.pages) ? [...new Set(found.pages)] : []
    if (!isValidSource(found, pages))
      throw new Error(`Demo: no artifact ${JSON.stringify(address)}`)
    return {
      title: found.title.slice(0, 300) || titleOf(address.file),
      pages,
      revision: found.revision,
    }
  }
  return {
    title: titleOf(address.file),
    pages: [address.file.split("/").at(-1) ?? address.file],
    revision: fingerprint(`local|${keyOf(address)}`),
  }
}

export function listForAddress(
  threads: Map<string, CommentThread[]>,
  address: ArtifactFeedbackAddress,
): CommentThread[] {
  checkAddress(address)
  const key = keyOf({ ...address, file: artifactKey(address.file) })
  let list = threads.get(key)
  if (!list) {
    list = []
    threads.set(key, list)
    while (threads.size > CAPS.artifacts) {
      const oldest = threads.keys().next().value
      if (oldest === undefined) break
      threads.delete(oldest)
    }
  }
  return list
}

/** listForAddress has scoped the list to this artifact, including its other pages. */
export function threadIn(list: CommentThread[], id: string): CommentThread {
  const found = list.find((thread) => thread.id === id)
  if (!found) throw new Error("Demo: this thread is not on the artifact.")
  return found
}

/** Adds a comment thread (or a reply) to a bounded list; the caller has checked the page. */
export function addComment(
  list: CommentThread[],
  doc: string,
  input: ArtifactFeedbackPost,
  newId: (prefix: string) => string,
  now: number,
): CommentThread {
  const remark = trimmed(input.remark).slice(0, MAX_TEXT)
  if (remark === "") throw new Error("Demo: a comment needs words")
  if (input.thread) {
    const thread = threadIn(list, input.thread)
    if (thread.state === "resolved") throw new Error("Reopen this thread before replying.")
    thread.replies.push({
      id: newId("demo-reply"),
      author: { name: ME.name, email: ME.email },
      text: remark,
      at: now,
      via: "app",
    })
    dropOldest(thread.replies, CAPS.replies)
    return clone(thread)
  }
  const id = newId("demo-thread")
  const quote = input.quote ?? ""
  const thread: CommentThread = {
    id,
    doc,
    item: null,
    quote,
    state: "open",
    comments: [
      {
        id,
        doc,
        quote,
        remark,
        created: now,
        author: ME.name,
        ...(input.for ? { for: input.for } : {}),
        ...(input.spot ? { spot: input.spot } : {}),
        ...(input.revision ? { artifactRevision: input.revision } : {}),
      },
    ],
    replies: [],
    delivery: "immediate",
  }
  list.push(thread)
  dropOldest(list, CAPS.threads)
  return clone(thread)
}

export function withThreadHandling(thread: CommentThread): CommentThread {
  const root = thread.comments.at(-1)
  if (!root || root.for === "person" || !thread.id.startsWith("demo-thread")) return thread
  const handling = threadHandling(thread.comments, {
    now: Date.now(),
    agent: "Claude Code",
    reach: "busy",
    busyWith: "this artifact",
    helper: { name: "Sonnet 5.6", line: `Reading ${thread.doc}` },
    deadline: DEMO_PICK_MS,
  })
  return handling ? { ...thread, handling } : thread
}

export function runHelperAnswer(
  thread: CommentThread,
  after: number,
  nextId: (prefix: string) => string,
): void {
  const root = thread.comments.at(-1)
  if (!root || root.answeredBy === "helper" || root.answer !== undefined) return
  Object.assign(root, { answeredBy: "helper", delivered: true, pickedAt: Date.now() })
  setTimeout(() => {
    if (root.answer !== undefined || thread.state === "resolved") return
    Object.assign(root, {
      answer:
        "Yes. The page reads that value from the saved plan, so changing it there changes it here.",
      answered: Date.now(),
    })
    thread.replies.push({
      id: nextId("demo-reply"),
      author: { name: "Agent", email: "" },
      text: String(root.answer),
      at: Date.now(),
      via: "agent",
      ...(root.answeredBy === "helper" ? { helper: "Sonnet 5.6" } : {}),
    })
  }, after)
}

export function runAgentChange(
  thread: CommentThread,
  change: { answer: string; apply: () => void },
  nextId: (prefix: string) => string,
): void {
  const root = thread.comments.at(-1)
  if (!root || root.answer !== undefined) return
  Object.assign(root, { answeredBy: "agent", delivered: true, pickedAt: Date.now() })
  setTimeout(() => {
    if (root.answer !== undefined || thread.state === "resolved") return
    Object.assign(root, { answer: change.answer, answered: Date.now() })
    thread.replies.push({
      id: nextId("demo-reply"),
      author: { name: "Claude Code", email: "" },
      text: change.answer,
      at: Date.now(),
      via: "agent",
    })
    change.apply()
  }, 3500)
}
