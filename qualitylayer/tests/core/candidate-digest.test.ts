// The digest a check's result is bound to: two states of the code never share one, and a state Git
// cannot read has none.

import { afterEach, beforeEach, expect, test } from "bun:test"
import { rm } from "node:fs/promises"
import { join } from "node:path"
import { computeCandidateProofDigest } from "../../src/core/factory-runtime/candidate-digest.ts"
import { type Ctx, realCtx } from "../../src/ctx.ts"
import { type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"

let repo: TmpRepo
let ctx: Ctx
beforeEach(async () => {
  repo = await tmpRepo()
  ctx = realCtx({ env: repo.env, cwd: repo.repo })
  await write("app.txt", "clean\n")
  await repo.git(["add", "-A"])
  await repo.git(["commit", "--quiet", "-m", "clean"])
})
afterEach(() => repo.cleanup())

const write = (name: string, text: string) => Bun.write(join(repo.repo, name), text)
const digest = async (on = ctx) => (await computeCandidateProofDigest(on, repo.repo)).combinedDigest

test("a diff program that is not on this computer hides no change", async () => {
  await repo.git(["config", "diff.external", "no-such-diff-program"])
  const seen = [await digest()]
  for (const text of ["broken\n", "broken in another way\n"]) {
    await write("app.txt", text)
    seen.push(await digest())
  }
  expect(new Set(seen).size).toBe(3)
})

test("a state Git cannot read has no digest", async () => {
  expect(await digest()).toMatch(/^[0-9a-f]{64}$/)
  for (const broken of ["rev-parse", "diff", "ls-files"]) {
    const failing: Ctx = {
      ...ctx,
      git: {
        ...ctx.git,
        run: async (cwd, args, options) =>
          args[0] === broken
            ? { code: 128, stdout: "", stderr: "fatal: index file corrupt" }
            : ctx.git.run(cwd, args, options),
      },
    }
    await expect(digest(failing)).rejects.toThrow("index file corrupt")
  }
})

test("a repository without a commit has one", async () => {
  await rm(join(repo.repo, ".git"), { recursive: true })
  await repo.git(["init", "--quiet"])
  const first = await digest()
  await write("app.txt", "other\n")
  expect(await digest()).not.toBe(first)
})
