// One change of an artifact as the App posts it, checked before anything reads the file. What the person
// saves there is kept as a version.

import type { ArtifactMutation } from "../core/artifact/workspace.ts"
import { err, ok, type Result } from "../ctx.ts"

type Body = Record<string, unknown>
type Read = (body: Body, expected: string) => ArtifactMutation | null

const text = (value: unknown): string | null => (typeof value === "string" ? value : null)

const plain =
  (action: "delete" | "deleteDraft" | "restoreDraft"): Read =>
  (_body, expected) => ({ action, expected })

/** An Undo names what it takes back: something newer stays. */
const undo =
  (action: "undoRestore" | "part"): Read =>
  (body, expected) => {
    const id = text(body.id)
    return id === null ? { action, expected } : { action, expected, id }
  }

const named =
  (action: "copy" | "rename" | "copyDraft"): Read =>
  (body, expected) => {
    const name = text(body.name)
    return name === null ? null : { action, name, expected }
  }

const metadata: Read = (body, expected) => {
  const [title, purpose] = [text(body.title), text(body.purpose)]
  if (title === null && purpose === null) return null
  return {
    action: "metadata",
    expected,
    keep: true,
    ...(title === null ? {} : { title: title.slice(0, 300) }),
    ...(purpose === null ? {} : { purpose: purpose.slice(0, 2000) }),
  }
}

const READS: Record<string, Read> = {
  write: (body, expected) => {
    const html = text(body.html)
    return html === null ? null : { action: "write", html, expected, keep: true }
  },
  restore: (body, expected) => {
    const id = text(body.id)
    return id === null ? null : { action: "restore", id, expected }
  },
  undoRestore: undo("undoRestore"),
  part: undo("part"),
  join: ({ older }, expected) =>
    Array.isArray(older) && older.length <= 50 && older.every((each) => typeof each === "string")
      ? { action: "join", older, expected }
      : null,
  metadata,
  copy: named("copy"),
  rename: named("rename"),
  copyDraft: named("copyDraft"),
  delete: plain("delete"),
  deleteDraft: plain("deleteDraft"),
  restoreDraft: plain("restoreDraft"),
}

const bad = (message: string): Result<never> => err({ code: "bad_args", message })

export function mutationOf(body: Body): Result<ArtifactMutation> {
  const { expected, action } = body
  if (typeof expected !== "string" || !/^(?:0|[a-f0-9]{64})$/.test(expected))
    return bad("Read the source revision before changing an artifact")
  const read = typeof action === "string" && Object.hasOwn(READS, action) ? READS[action] : null
  const change = read?.(body, expected) ?? null
  return change === null ? bad("Unknown artifact operation or missing fields") : ok(change)
}
