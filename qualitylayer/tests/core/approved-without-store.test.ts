// An agent's sandbox may keep its commands from writing to `.git`. An approval it records still names what
// was approved, so the App does not ask for the same files again.

import { expect, test } from "bun:test"
import { chmod } from "node:fs/promises"
import { join } from "node:path"
import { changedSince, contentsNow } from "../../src/core/ship/file-contents.ts"
import { realCtx } from "../../src/ctx.ts"
import { tmpRepo } from "../helpers/tmpRepo.ts"

test.skipIf(process.platform === "win32")(
  "files are named where git cannot keep them",
  async () => {
    const repo = await tmpRepo()
    const objects = join(repo.repo, ".git", "objects")
    try {
      await Bun.write(join(repo.repo, "new.txt"), "approved words\n")
      const ctx = realCtx({ cwd: repo.repo, env: repo.env })
      await chmod(objects, 0o500)
      const approved = await contentsNow(ctx, repo.repo, ["new.txt"], true)
      expect(approved["new.txt"]).toMatch(/^100644 [0-9a-f]{40}$/)
      expect(await changedSince(ctx, repo.repo, approved)).toEqual([])
      await Bun.write(join(repo.repo, "new.txt"), "other words\n")
      expect(await changedSince(ctx, repo.repo, approved)).toEqual(["new.txt"])
    } finally {
      await chmod(objects, 0o700)
      repo.cleanup()
    }
  },
)
