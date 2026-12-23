// A commit that opens a whole repository touches thousands of files: its raw inventory runs past
// 1 MB (the plaintext switch listed 7,181 files in 1.1 MB, 21 December 2026). The changes reader
// must still list it instead of reporting that the workflow's patches could not be read.

import { expect, test } from "bun:test"
import { mkdirSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { commitParts } from "../../src/core/git/workflow-parts-git.ts"
import type { Task } from "../../src/core/task/store.ts"
import { realCtx } from "../../src/ctx.ts"
import { tmpRepo } from "../helpers/tmpRepo.ts"

test("a commit whose raw inventory is over 1 MB is still read", async () => {
  const repo = await tmpRepo()
  try {
    const folder = join(repo.repo, "wide", "a-long-folder-name-".repeat(10))
    mkdirSync(folder, { recursive: true })
    for (let i = 0; i < 4000; i++) writeFileSync(join(folder, `file-${i}.txt`), `${i}\n`)
    await repo.git(["add", "wide"])
    await repo.git(["commit", "-q", "-m", "wide"])
    const commit = await repo.git(["rev-parse", "HEAD"])
    const raw = await repo.git([
      "diff-tree",
      "--no-commit-id",
      "--raw",
      "--abbrev=64",
      "-r",
      "-z",
      commit,
    ])
    expect(raw.length).toBeGreaterThan(1024 * 1024)
    const task = { repoRoot: repo.repo, dir: join(repo.repo, "docs/plans/t"), slug: "t" } as Task
    const read = await commitParts(realCtx({ cwd: repo.repo }), task, commit, {
      metadata: true,
      limit: 64 * 1024 * 1024,
    })
    expect(read.parts).toHaveLength(4000)
  } finally {
    await repo.cleanup?.()
  }
}, 60_000)
