// A task's pull request body is a record the Reader can open (records/pull-request-body.md): the
// file `gh` was handed once the pull request was opened, or, before that, the body as it will be sent,
// cut from 03-verify.md. No other file of records/ is readable for a task.

import { expect, test } from "bun:test"
import { NAMES } from "../../src/core/docs/names.ts"
import { readRecord } from "../../src/core/interaction-docs/records.ts"
import { pullRequestBody } from "../../src/core/ship/pr-body.ts"
import type { Task } from "../../src/core/task/store.ts"
import { memCtx } from "../helpers/memCtx.ts"

const PATH = "records/pull-request-body.md"
const VERIFY = `# Verify: the change

## Why

An agent is never lost.

## Code

<!-- ql:code -->
All 3 points pass · 4 commits
<!-- /ql:code -->

## Ship

<!-- ql:ship -->
Not shipped yet.
<!-- /ql:ship -->
`
const task = { dir: "/repo/task", repoRoot: "/repo", runtimeDir: "/home/task" } as Task

test("before the pull request is opened it is the body as it will be sent, from the Verify document", async () => {
  const { ctx } = memCtx()
  await ctx.fs.writeFile(`/repo/task/${NAMES.verify}`, VERIFY)
  const text = await readRecord(ctx, task, PATH)
  expect(text).toBe(pullRequestBody(VERIFY).trim())
  expect(text).toContain("An agent is never lost.")
  expect(text).not.toContain("## Code")
  expect(text).not.toContain("## Ship")
  expect(text).not.toContain("ql:ship")
})

test("once it was sent it is the file as it was written, with the links added after opening", async () => {
  const { ctx } = memCtx()
  await ctx.fs.writeFile(`/repo/task/${NAMES.verify}`, VERIFY)
  await ctx.fs.writeFile(`/repo/task/${PATH}`, "## Why\n\nAs sent, with links.\n")
  expect(await readRecord(ctx, task, PATH)).toBe("## Why\n\nAs sent, with links.\n")
})

test("a task with no Verify document has no body to read", async () => {
  const { ctx } = memCtx()
  await expect(readRecord(ctx, task, PATH)).rejects.toThrow()
})

test("no other file of records/ is readable, and nothing outside the task", async () => {
  const { ctx } = memCtx()
  await ctx.fs.writeFile(`/repo/task/${NAMES.verify}`, VERIFY)
  await ctx.fs.writeFile("/repo/task/records/it1-scenario-1.txt", "raw output")
  for (const path of [
    "records/it1-scenario-1.txt",
    "records/pull-request-body.md/secret",
    "records/../03-verify.md",
    "records/pull-request-body.md\\x",
    "/records/pull-request-body.md",
    "03-verify.md",
  ])
    await expect(readRecord(ctx, task, path)).rejects.toThrow()
})
