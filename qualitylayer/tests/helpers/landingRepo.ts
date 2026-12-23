// One shipped task in a temporary repository for the core landing tests (tests/core/ship-landing*.test.ts):
// a fresh repository per test, the task's documents, and the build's branch with its approval.

import { afterEach, beforeEach } from "bun:test"
import { symlinkSync } from "node:fs"
import { mkdir } from "node:fs/promises"
import { delimiter, join } from "node:path"
import { recordApproval } from "../../src/core/ship/landing.ts"
import type { Task } from "../../src/core/task/store.ts"
import { type Ctx, realCtx } from "../../src/ctx.ts"
import { type TmpRepo, tmpRepo } from "./tmpRepo.ts"

export const SLUG = "2026-11-03-landing"

export let repo: TmpRepo
export let task: Task
export let ctx: Ctx

let realGit: string | null | undefined

/**
 * macOS's /usr/bin/git looks up the developer tools on every call, about half of a small git command's
 * time, and one landing test makes over a hundred. The program it finds is put first on PATH instead.
 */
async function directGit(): Promise<void> {
  if (process.platform !== "darwin") return
  if (realGit === undefined) {
    const found = Bun.spawnSync(["/usr/bin/xcrun", "--find", "git"], { stderr: "ignore" })
    realGit = found.exitCode === 0 ? found.stdout.toString().trim() : null
  }
  if (realGit === null) return
  const bin = join(repo.root, "git-bin")
  await mkdir(bin)
  symlinkSync(realGit, join(bin, "git"))
  repo.env.PATH = `${bin}${delimiter}${repo.env.PATH}`
}

/** Registers the per-test repository; call once at the top of a test file. */
export function landingRepo(): void {
  beforeEach(async () => {
    repo = await tmpRepo()
    await directGit()
    const dir = join(repo.repo, "docs", "plans", SLUG)
    await mkdir(dir, { recursive: true })
    await Bun.write(join(dir, "01-plan.md"), "---\nstage: shipped\nbase_ref: main\n---\n# Task\n")
    task = {
      slug: SLUG,
      repoRoot: repo.repo,
      dir,
      runtimeDir: join(repo.root, "runtime"),
      stage: "shipped",
      overrides: [],
    } as unknown as Task
    ctx = realCtx({ env: repo.env, cwd: repo.repo })
  })
  afterEach(() => repo.cleanup())
}

export const git = (...args: string[]) => repo.git(args)
export const sha = (ref: string) => git("rev-parse", ref)

export async function commit(file: string, text: string, message: string): Promise<string> {
  await Bun.write(join(repo.repo, file), text)
  await git("add", file)
  await git("commit", "--quiet", "-m", message)
  return sha("HEAD")
}

/** The build: a branch with two commits, then the approval records its head. */
export async function approvedBranch(): Promise<{ approved: string }> {
  await git("switch", "--quiet", "-c", "ql/feature")
  await commit("feature.txt", "one\n", "feature: one")
  const approved = await commit("feature.txt", "one\ntwo\n", "feature: two")
  await recordApproval(ctx, task, "ql/feature")
  return { approved }
}
