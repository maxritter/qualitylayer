// Comments on lines left open when the change is approved go to the pull request as notes, once, and
// never to the agent: one review on their lines, a Replace with as a suggested change, and the same
// notes listed in the review's text when GitHub will not take them on their lines.

import { describe, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { type Comment, putDrafts, readComments } from "../../src/core/gate/comments.ts"
import {
  listedReviewOf,
  noteBody,
  postPullRequestNotes,
  pullRequestNote,
  reviewOf,
} from "../../src/core/ship/pr-notes.ts"
import type { Task } from "../../src/core/task/store.ts"
import { realCtx } from "../../src/ctx.ts"
import { fakeExecutable } from "../helpers/fakeExecutable.ts"

const note = (over: Partial<Comment> = {}): Comment => ({
  id: "n",
  doc: "final",
  quote: "",
  remark: "Read the limit from the plan.",
  created: 1,
  anchor: { file: "src/meter.ts", side: "new", line: 12 },
  ask: "change",
  ...over,
})

describe("what goes to the pull request", () => {
  test("open change requests and replacements on lines; never questions, the team's, answered or sent ones", () => {
    expect(pullRequestNote(note())).toBe(true)
    expect(pullRequestNote(note({ ask: "replace", replace: "x" }))).toBe(true)
    expect(pullRequestNote(note({ ask: "question" }))).toBe(false)
    expect(pullRequestNote(note({ source: "team" }))).toBe(false)
    expect(pullRequestNote(note({ answer: "Done." }))).toBe(false)
    expect(pullRequestNote(note({ prNote: "https://github.com/o/r/pull/1" }))).toBe(false)
    expect(pullRequestNote(note({ anchor: undefined }))).toBe(false)
    const marked = { doc: "build", anchor: undefined, ask: undefined, delivered: true }
    const build = { kind: "diff" as const, id: "src/a.ts", line: 3, end: 5 }
    expect(pullRequestNote(note({ ...marked, build, for: "pull-request" }))).toBe(true)
    // One the agents had while they worked is theirs.
    expect(pullRequestNote(note({ ...marked, build }))).toBe(false)
    expect(reviewOf([note({ ...marked, build })]).comments[0]).toMatchObject({
      path: "src/a.ts",
      line: 5,
      side: "RIGHT",
    })
  })

  test("one review on the lines, the old side on the left; Replace with is a suggested change", () => {
    const review = reviewOf([
      note(),
      note({
        id: "r",
        ask: "replace",
        replace: "const limit = plan.limit",
        anchor: { file: "src/a.ts", side: "old", line: 3 },
      }),
    ])
    expect(review.event).toBe("COMMENT")
    expect(review.comments).toEqual([
      { path: "src/meter.ts", line: 12, side: "RIGHT", body: "Read the limit from the plan." },
      {
        path: "src/a.ts",
        line: 3,
        side: "LEFT",
        body: "Read the limit from the plan.\n\n```suggestion\nconst limit = plan.limit\n```",
      },
    ])
    expect(listedReviewOf([note()]).body).toContain(
      "- `src/meter.ts:12` Read the limit from the plan.",
    )
    expect(noteBody(note())).toBe("Read the limit from the plan.")
  })
})

/** A `gh` that refuses every review: its folder, for a PATH. */
function fakeExecutableRefusingAll(root: string): string {
  const bin = join(root, "refusing")
  mkdirSync(bin, { recursive: true })
  fakeExecutable(bin, "gh", 'console.error("Not Found"); process.exit(1);')
  return bin
}

describe("posting the notes", () => {
  async function fixture(refuseLines: boolean) {
    const root = mkdtempSync(join(tmpdir(), "ql-pr-notes-"))
    const repo = join(root, "repo")
    mkdirSync(repo, { recursive: true })
    const bin = join(root, "bin")
    mkdirSync(bin, { recursive: true })
    const calls = join(root, "calls.ndjson")
    fakeExecutable(
      bin,
      "gh",
      `import { appendFileSync, readFileSync } from "node:fs";
      const args = process.argv.slice(2);
      const sent = JSON.parse(readFileSync(args[args.indexOf("--input") + 1], "utf8"));
      appendFileSync(${JSON.stringify(calls)}, JSON.stringify({ args, sent }) + "\\n");
      if (${refuseLines} && sent.comments) { console.error("Unprocessable Entity: line must be part of the diff"); process.exit(1) }
      console.log("{}");`,
    )
    const ctx = realCtx({
      env: { PATH: `${bin}:${process.env.PATH ?? ""}`, HOME: root },
      cwd: repo,
    })
    const task = { runtimeDir: join(root, "runtime"), repoRoot: repo } as Task
    mkdirSync(task.runtimeDir, { recursive: true })
    await putDrafts(ctx, task, "final", [
      { quote: "", remark: "Use the plan's limit.", anchor: note().anchor, ask: "change" },
      { quote: "", remark: "Why?", anchor: note().anchor, ask: "question" },
    ])
    const read = () =>
      readFileSync(calls, "utf8")
        .trim()
        .split("\n")
        .map(
          (l) => JSON.parse(l) as { args: string[]; sent: { comments?: unknown[]; body: string } },
        )
    return { root, ctx, task, read }
  }

  test("the open change request goes as one review on its line, once; the question stays", async () => {
    const f = await fixture(false)
    try {
      const url = "https://github.com/acme/billing/pull/42"
      expect(await postPullRequestNotes(f.ctx, f.task, url)).toEqual({ posted: 1 })
      const [call] = f.read()
      expect(call?.args.slice(0, 4)).toEqual([
        "api",
        "repos/acme/billing/pulls/42/reviews",
        "--method",
        "POST",
      ])
      expect(call?.sent.comments).toHaveLength(1)
      const after = await readComments(f.ctx, f.task)
      expect(after.map((c) => [c.remark, c.prNote])).toEqual([
        ["Use the plan's limit.", url],
        ["Why?", undefined],
      ])
      expect(await postPullRequestNotes(f.ctx, f.task, url)).toEqual({ posted: 0 })
      expect(f.read()).toHaveLength(1)
    } finally {
      rmSync(f.root, { recursive: true, force: true })
    }
  })

  test("a refusal both ways is not tried again on every read of the pull request", async () => {
    const f = await fixture(true)
    try {
      const url = "https://github.com/acme/billing/pull/7"
      const failing = fakeExecutableRefusingAll(f.root)
      const ctx = realCtx({
        env: { PATH: `${failing}:${process.env.PATH ?? ""}`, HOME: f.root },
        cwd: f.task.repoRoot,
      })
      expect((await postPullRequestNotes(ctx, f.task, url)).posted).toBe(0)
      const again = await postPullRequestNotes(ctx, f.task, url)
      expect(again.error).toContain("tried again soon")
    } finally {
      rmSync(f.root, { recursive: true, force: true })
    }
  })

  test("a review GitHub refuses on its lines goes again as one listed in its text", async () => {
    const f = await fixture(true)
    try {
      expect(
        await postPullRequestNotes(f.ctx, f.task, "https://github.com/acme/billing/pull/42"),
      ).toEqual({ posted: 1 })
      const calls = f.read()
      expect(calls).toHaveLength(2)
      expect(calls[1]?.sent.comments).toBeUndefined()
      expect(calls[1]?.sent.body).toContain("`src/meter.ts:12` Use the plan's limit.")
    } finally {
      rmSync(f.root, { recursive: true, force: true })
    }
  })
})
