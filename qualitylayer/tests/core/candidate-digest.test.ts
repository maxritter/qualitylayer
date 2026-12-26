// The digest a check's result is bound to: two states of the code never share one, and a state Git
// cannot read has none.

import { afterEach, beforeEach, expect, test } from "bun:test"
import { chmod, rm, symlink } from "node:fs/promises"
import { join } from "node:path"
import { computeCandidateProofDigest } from "../../src/core/factory-runtime/candidate-digest.ts"
import { type Ctx, realCtx } from "../../src/ctx.ts"
import { addSubmodule } from "../helpers/submodule.ts"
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

test("an untracked script that may no longer run is another state", async () => {
  await write("check.sh", "exit 0\n")
  await chmod(join(repo.repo, "check.sh"), 0o755)
  const first = await digest()
  await chmod(join(repo.repo, "check.sh"), 0o644)
  expect(await digest()).not.toBe(first)
})

test("an untracked link to another folder is another state", async () => {
  const link = join(repo.repo, "tools")
  await symlink("good", link)
  const first = await digest()
  await rm(link)
  await symlink("broken", link)
  expect(await digest()).not.toBe(first)
})

test("each edit inside a submodule is another state", async () => {
  const inside = await addSubmodule(repo)
  const seen = [await digest()]
  for (const text of ["one\n", "two\n"]) {
    await Bun.write(join(inside, "lib.txt"), text)
    seen.push(await digest())
  }
  await Bun.write(join(inside, "new.txt"), "new\n")
  seen.push(await digest())
  await Bun.write(join(inside, "new.txt"), "newer\n")
  seen.push(await digest())
  expect(new Set(seen).size).toBe(5)
  expect(await digest()).toBe(seen[4] as string)
})
