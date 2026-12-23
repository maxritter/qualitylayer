// The Create pull request sheet over the landing tests' repository (landingRepo.ts): a change approved
// and not committed, and the sheet's steps taken for exactly what the sheet showed.

import { beforeEach } from "bun:test"
import { chmod, mkdir } from "node:fs/promises"
import { join } from "node:path"
import { recordApproval } from "../../src/core/ship/landing.ts"
import { type PublishStep, publishStep } from "../../src/core/ship/publish.ts"
import { publishFacts } from "../../src/core/ship/publish-facts.ts"
import { patchReadme } from "../../src/core/task/store.ts"
import type { Ctx } from "../../src/ctx.ts"
import { commit, ctx, git, landingRepo, repo, task } from "./landingRepo.ts"

export let start = ""

/** Registers the per-test repository with its base pushed; call once at the top of a test file. */
export function publishRepo(): void {
  landingRepo()
  beforeEach(async () => {
    await write("calc.py", "minus\n")
    await write("old.py", "old\n")
    await git("add", "calc.py", "old.py")
    start = await commit("notes.txt", "notes\n", "notes")
    await patchReadme(ctx, task, { base: start })
    task.title = "Add mean and fix add"
    await repo.withRemote()
  })
}

export const at = (file: string) => join(repo.repo, file)
export const write = (file: string, text: string) => Bun.write(at(file), text)
export const read = (file: string) => Bun.file(at(file)).text()
export const status = () => repo.git(["status", "--porcelain", "--", ".", ":!docs"])

export async function plan(files: string[]): Promise<void> {
  await Bun.write(
    join(task.dir, "agents", "02-implement.md"),
    `# Build\n\n## Task cards\n\n### Slice 1: one\n\n- [x] T1 one\n\n#### T1\n- **Objective:** one\n- **Files:** ${files.map((f) => `\`${f}\``).join(", ")}\n`,
  )
}

/** Approved on a branch of its own (or on main): a changed, a new and a deleted file. */
export async function approved(branch = "ql/feature"): Promise<void> {
  await plan(["calc.py", "mean.py", "old.py"])
  if (branch !== "main") await git("switch", "--quiet", "-c", branch)
  await write("calc.py", "plus\n")
  await write("mean.py", "mean\n")
  await Bun.file(at("old.py")).delete()
  await recordApproval(ctx, task, branch)
}

export async function hook(name: string, body: string): Promise<void> {
  const file = at(`.git/hooks/${name}`)
  await mkdir(at(".git/hooks"), { recursive: true })
  await Bun.write(file, `#!/bin/sh\n${body}\n`)
  await chmod(file, 0o755)
}

export async function facts() {
  const found = await publishFacts(ctx, task)
  if (!found.ok) throw new Error(found.error.message)
  return found.data
}

export async function take(step: PublishStep, more: Record<string, unknown> = {}) {
  const { revision, message, to } = await facts()
  const result = await publishStep(ctx, task, step, { revision, message, to, ...more })
  if (!result.ok) throw new Error(result.error.message)
  return result.data
}

export const stopped = async (step: PublishStep, more?: Record<string, unknown>) => {
  const result = await take(step, more)
  if (result.done) throw new Error("the step went through")
  return result
}

/** An empty bare repository in the fixture's folder. */
export async function bare(name: string): Promise<string> {
  const path = join(repo.root, name)
  await mkdir(path, { recursive: true })
  await git("init", "--quiet", "--bare", path)
  return path
}

/** The input of a click on the sheet as it is now. */
export async function sheet(on: Ctx = ctx) {
  const shown = await publishFacts(on, task)
  if (!shown.ok) throw new Error(shown.error.message)
  const { revision, message, to, branch } = shown.data
  return { revision, message, to, branch }
}

export async function step(name: PublishStep, input: Record<string, unknown>, on: Ctx = ctx) {
  const result = await publishStep(on, task, name, input)
  if (!result.ok) throw new Error(result.error.message)
  return result.data
}
