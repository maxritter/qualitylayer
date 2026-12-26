// Comments on lines of the change in the review workspace carry what they ask for. A question is
// handed to the agent waiting at the final review at once and answered beside its line; a change or
// exact replacement lines wait for the person's decision and go to the fix helper then; a question
// never does.

import { describe, expect, test } from "bun:test"
import {
  putDrafts,
  readComments,
  resolveComments,
  takeReviewQuestions,
} from "../../src/core/gate/comments.ts"
import { open, record, wait } from "../../src/core/gate/gate.ts"
import { resolveThread } from "../../src/core/interaction-docs/threads.ts"
import { draftsOf } from "../../src/core/review/line-drafts.ts"
import { ensureDraftDescription } from "../../src/core/ship/closing-record.ts"
import { pullRequestNote } from "../../src/core/ship/pr-notes.ts"
import type { Task } from "../../src/core/task/store.ts"
import { memCtx } from "../helpers/memCtx.ts"
import { verifyFixture, writeAgentVerify } from "../helpers/verifyFixture.ts"

const anchor = (line: number) => ({ file: "src/main.ts", side: "new" as const, line })

describe("what a comment on a line asks for", () => {
  test("a question, a change and replacement lines keep their kind; replacement lines only on a replacement", async () => {
    const { ctx } = memCtx()
    const task = { runtimeDir: "/runtime/task" }
    const saved = await putDrafts(ctx, task, "final", [
      {
        quote: "src/main.ts:1  version()",
        remark: "Why not a flag?",
        anchor: anchor(1),
        ask: "question",
      },
      {
        quote: "src/main.ts:2  x",
        remark: "Use the constant.",
        anchor: anchor(2),
        ask: "change",
        replace: "ignored",
      },
      {
        quote: "src/main.ts:3  y",
        remark: "Off by one.",
        anchor: anchor(3),
        ask: "replace",
        replace: "  y >= LIMIT",
      },
      { quote: "", remark: "No line, no kind.", ask: "question" },
    ])
    expect(saved.map((c) => [c.ask, c.replace])).toEqual([
      ["question", undefined],
      ["change", undefined],
      ["replace", "  y >= LIMIT"],
      [undefined, undefined],
    ])
  })

  test("a question is handed over at once, once; a change and a replacement stay drafts", async () => {
    const { ctx } = memCtx()
    const task = { runtimeDir: "/runtime/task" }
    await putDrafts(ctx, task, "final", [
      {
        quote: "src/main.ts:1  version()",
        remark: "Why not a flag?",
        anchor: anchor(1),
        ask: "question",
      },
      { quote: "src/main.ts:2  x", remark: "Use the constant.", anchor: anchor(2), ask: "change" },
    ])
    const asked = await takeReviewQuestions(ctx, task)
    expect(asked.map((c) => c.remark)).toEqual(["Why not a flag?"])
    expect(asked[0]?.delivered).toBe(true)
    expect(asked[0]?.pickedAt).toBeDefined()
    expect(await takeReviewQuestions(ctx, task)).toEqual([])
    const after = await readComments(ctx, task)
    expect(after.find((c) => c.ask === "change")?.delivered).toBeUndefined()
  })

  test("one asked while the review waits does not wait with it: answered, it is no draft any more", async () => {
    const { ctx } = memCtx()
    const task = { runtimeDir: "/runtime/task" }
    const line = (ask: "question" | "change", at: number) => ({
      quote: `src/main.ts:${at}  x`,
      remark: `A ${ask}`,
      anchor: anchor(at),
      ask,
    })
    await putDrafts(ctx, task, "final", [line("question", 1), line("change", 2)], "verify")
    const [asked] = await takeReviewQuestions(ctx, task)
    expect(asked?.remark).toBe("A question")
    await resolveComments(ctx, task, [String(asked?.id)], "Because.")
    expect(draftsOf({ comments: await readComments(ctx, task) }).map((c) => c.remark)).toEqual([
      "A change",
    ])
  })

  test("a thread the person resolved is no unsent request, and saving other drafts keeps it", async () => {
    const { ctx } = memCtx()
    const task = { runtimeDir: "/runtime/task" }
    const draft = { quote: "", remark: "Settled", anchor: anchor(1), ask: "change" as const }
    const [saved] = await putDrafts(ctx, task, "final", [draft], "verify")
    await resolveThread(ctx, { ...task, stage: "verify" } as Task, String(saved?.id))
    expect(draftsOf({ comments: await readComments(ctx, task) })).toEqual([])
    await putDrafts(ctx, task, "final", [{ ...draft, remark: "New" }], "verify")
    const after = await readComments(ctx, task)
    expect(after.map((c) => c.remark)).toEqual(["Settled", "New"])
  })

  test("a question already handed over survives the person saving their drafts again, and its answer stays", async () => {
    const { ctx } = memCtx()
    const task = { runtimeDir: "/runtime/task" }
    const drafts = [
      {
        quote: "src/main.ts:1  version()",
        remark: "Why not a flag?",
        anchor: anchor(1),
        ask: "question" as const,
      },
    ]
    await putDrafts(ctx, task, "final", drafts)
    const [asked] = await takeReviewQuestions(ctx, task)
    if (asked === undefined) throw new Error("no question taken")
    await resolveComments(ctx, task, [asked.id], "A flag would need a second entry point.")
    await putDrafts(ctx, task, "final", [
      { quote: "src/main.ts:2  x", remark: "Use the constant.", anchor: anchor(2), ask: "change" },
    ])
    const after = await readComments(ctx, task)
    expect(after.find((c) => c.id === asked.id)?.answer).toBe(
      "A flag would need a second entry point.",
    )
    expect(after.filter((c) => c.ask === "change")).toHaveLength(1)
  })
})

describe("the final review's wait", () => {
  async function inReview() {
    const f = await verifyFixture()
    await f.judge()
    const task = await f.reload()
    await ensureDraftDescription(f.ctx, task)
    await writeAgentVerify(f)
    const opened = await open(f.ctx, task, "final")
    if (!opened.ok) throw new Error(opened.error.message)
    return { f, task }
  }

  test("a question on a line wakes it with the question and how to answer it", async () => {
    const { f, task } = await inReview()
    await putDrafts(f.ctx, task, "final", [
      {
        quote: "src/main.ts:1  version()",
        remark: "Why not a flag?",
        anchor: anchor(1),
        ask: "question",
      },
    ])
    const outcome = await wait(f.ctx, task)
    expect(outcome.ok).toBe(true)
    if (!outcome.ok || outcome.data.decision !== "comments") throw new Error("no comments decision")
    expect(outcome.data.comments.map((c) => c.remark)).toEqual(["Why not a flag?"])
    expect(outcome.data.then_do).toContain("changes no code")
    expect(outcome.data.then_do).toContain("qualitylayer comments resolve <id> --answer")
    // `next` is the one way to continue: the reply names it as the move after the answers.
    expect(outcome.data.then_do).toContain("qualitylayer next")
  })

  test("an approval leaves comments on lines out of the agent's notes: they are the pull request's", async () => {
    const { f, task } = await inReview()
    await putDrafts(f.ctx, task, "final", [
      { quote: "src/main.ts:2  x", remark: "Use the constant.", anchor: anchor(2), ask: "change" },
    ])
    const decided = await record(f.ctx, task, "approved")
    if (!decided.ok) throw new Error(decided.error.message)
    const outcome = await wait(f.ctx, task)
    if (!outcome.ok) throw new Error(outcome.error.message)
    expect(outcome.data.decision).toBe("approved")
    expect("notes" in outcome.data).toBe(false)
    // It stays for the pull request: the next opening posts it as a note.
    const left = (await readComments(f.ctx, task)).find((c) => c.ask === "change")
    expect(left !== undefined && pullRequestNote(left)).toBe(true)
  })

  test("a change request does not wake it: it waits for the decision", async () => {
    const { f, task } = await inReview()
    await putDrafts(f.ctx, task, "final", [
      { quote: "src/main.ts:2  x", remark: "Use the constant.", anchor: anchor(2), ask: "change" },
    ])
    const outcome = await wait(f.ctx, task)
    expect(outcome.ok && outcome.data.decision).not.toBe("comments")
    expect(
      (await readComments(f.ctx, task)).find((c) => c.ask === "change")?.delivered,
    ).toBeUndefined()
  })
})
