// Who decides about a request that nobody answers in the App: the agent's own dialog, or something else.

import { afterAll, beforeAll, expect, test } from "bun:test"
import { appendFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { unansweredOf } from "../../src/core/conversation/approvals-reviewer.ts"
import { createRun, updateRun } from "../../src/core/run/registry.ts"
import { realCtx } from "../../src/ctx.ts"

let root: string
beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), "ql-reviewer-"))
})
afterAll(() => rmSync(root, { recursive: true, force: true }))

const SESSION = "01a163e2-63ae-79a0-b000-000000000001"
const ctx = (extra: Record<string, string> = {}) =>
  realCtx({ cwd: root, env: { HOME: root, QUALITYLAYER_HOME: root, ...extra } })
const row = (turn_id: string, approvals_reviewer?: string) =>
  `${JSON.stringify({ type: "turn_context", payload: { turn_id, approval_policy: "on-request", approvals_reviewer } })}\n`
const record = (name: string, text: string) => {
  const path = join(root, `${name}.jsonl`)
  writeFileSync(path, text)
  return path
}
const asked = (transcript_path: unknown, turn_id = "t2") => ({
  session_id: SESSION,
  transcript_path,
  turn_id,
})

test("Claude Code and OpenCode ask the person themselves; an agent nobody checked counts as not asking", async () => {
  expect(await unansweredOf(ctx(), "claude-code", {})).toBe("asks")
  expect(await unansweredOf(ctx(), "opencode", {})).toBe("asks")
  expect(await unansweredOf(ctx(), "grok", {})).toBe("denied")
})

test("Codex asks the person only where its record names them for this very turn", async () => {
  const of = (path: unknown) => unansweredOf(ctx(), "codex", asked(path))
  expect(await of(record("user", row("t1", "auto_review") + row("t2", "user")))).toBe("asks")
  // The person switched to its reviewer in the terminal; the record is of an earlier turn; it says nothing.
  expect(await of(record("switched", row("t1", "user") + row("t2", "auto_review")))).toBe("denied")
  expect(await of(record("earlier", row("t1", "user")))).toBe("denied")
  expect(await of(record("silent", row("t2")))).toBe("denied")
  expect(await of(record("torn", `${row("t1", "user")}{"type":"turn_context","payl`))).toBe(
    "denied",
  )
  for (const none of [join(root, "missing.jsonl"), null, undefined, ""])
    expect(await of(none)).toBe("denied")
})

test("words in the conversation that look like the settings do not count", async () => {
  const path = record("said", row("t2", "auto_review"))
  appendFileSync(
    path,
    `${JSON.stringify({ type: "response_item", payload: { text: row("t2", "user") } })}\n`,
  )
  expect(await unansweredOf(ctx(), "codex", asked(path))).toBe("denied")
})

test("a session the person started with the reviewer keeps it", async () => {
  const run = createRun(root, {
    agent: "codex",
    cwd: root,
    purpose: { kind: "terminal" },
    idempotencyKey: "reviewer",
  } as Parameters<typeof createRun>[1])
  const path = record("chosen", row("t2", "auto_review"))
  const of = () => unansweredOf(ctx({ QUALITYLAYER_RUN: run.id }), "codex", asked(path))
  const set = (permMode: string, perm: "own" | "fewer") =>
    updateRun(root, run.id, 1, {
      nativeSession: SESSION,
      settings: { perm, permMode },
    } as Parameters<typeof updateRun>[3])
  set("auto-review", "fewer")
  expect(await of()).toBe("reviewer")
  set("on-request", "own")
  expect(await of()).toBe("denied")
})
