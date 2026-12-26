import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { readConfig } from "../config.ts"
import { type Frontmatter, parseDoc, withFrontmatter } from "../docs/frontmatter.ts"
import { FACTORY_LAYOUT, IDENTITY_FILE, LAYOUT } from "../docs/names.ts"
import { docTypeOf } from "../docs/schema.ts"
import { factoryLockPath } from "../factory-runtime/paths.ts"
import { plansDir, type RepoRef, taskDir, taskRuntimeDir } from "../paths.ts"
import { placeFor } from "./answers.ts"
import { boundSlug, sessionKey } from "./binding.ts"
import { listTaskDirs } from "./store-identity.ts"
import { appendEvent } from "./store-session.ts"

/** A task whose Plan file lost its front matter: written over, so no command sees the task. */
export type LostIdentity = { slug: string; path: string; message: string; move: string }

/** Whether a task's runtime records show it is a pinned factory task (never reconstructed as v15 Plan). */
async function isPinnedFactoryRuntime(ctx: Ctx, runtimeDir: string): Promise<boolean> {
  if (await ctx.fs.exists(factoryLockPath(runtimeDir))) return true
  const events = await ctx.fs.readFile(join(runtimeDir, "events.ndjson")).catch(() => "")
  return events.includes(`"layout":"${FACTORY_LAYOUT}"`) || events.includes('"factoryRunId":')
}

/** Whether a task's records show it past Plan (approved or building). */
async function pastPlan(ctx: Ctx, runtimeDir: string): Promise<boolean> {
  const events = await ctx.fs.readFile(join(runtimeDir, "events.ndjson")).catch(() => "")
  return /"event":"(?:gate_approved|implement_started)"/.test(events)
}

/**
 * The task of this checkout whose `01-plan.md` has no front matter left, though QualityLayer keeps
 * its records: the one this session or `QUALITYLAYER_TASK` names, else the only such one. Its reply
 * names the folder and the move, so an agent that wrote the file over never starts the task again.
 */
export async function lostIdentity(ctx: Ctx, repo: RepoRef): Promise<LostIdentity | null> {
  const lost: string[] = []
  for (const slug of await listTaskDirs(ctx, plansDir(repo.root))) {
    const file = join(taskDir(repo.root, slug), IDENTITY_FILE)
    if (!(await ctx.fs.exists(file))) continue
    if (!(await ctx.fs.exists(join(taskRuntimeDir(ctx, repo.id, slug), "events.ndjson")))) continue
    if (parseDoc(await ctx.fs.readFile(file)).frontmatter === null) lost.push(slug)
  }
  const key = sessionKey(ctx.env)
  const named =
    ctx.env.get("QUALITYLAYER_TASK") || (key !== null ? boundSlug(ctx, repo.id, key) : null)
  const slug = lost.find((s) => s === named) ?? (lost.length === 1 ? lost[0] : undefined)
  if (slug === undefined) return null
  const runtimeDir = taskRuntimeDir(ctx, repo.id, slug)
  const path = `${plansDir(repo.root).slice(repo.root.length + 1)}/${slug}/${IDENTITY_FILE}`
  if (await isPinnedFactoryRuntime(ctx, runtimeDir)) {
    return {
      slug,
      path,
      message: `Factory task ${slug} lost its front matter in ${path}. Restore it from Git (git checkout -- ${path}) rather than recreating it as a v15 Plan.`,
      move: `git checkout -- ${path}`,
    }
  }
  const past = await pastPlan(ctx, runtimeDir)
  return {
    slug,
    path,
    message: past
      ? `Task ${slug} is open, but ${path} lost its front matter (the task's identity) after the Plan was approved. Put the approved file back: git checkout -- ${path}, or restore its front matter by hand.`
      : `Task ${slug} is open, but ${path} lost its front matter (the task's identity). Run \`qualitylayer plan draft\`: it puts the front matter back and keeps what you wrote. Never start the task again.`,
    move: past ? `git checkout -- ${path}` : "qualitylayer plan draft",
  }
}

/** The `task_created` line of the task's records; a line that is not JSON is passed over. */
async function creationRecord(
  ctx: Ctx,
  runtimeDir: string,
): Promise<{ ts?: number; type?: string } | undefined> {
  const events = (await ctx.fs.readFile(join(runtimeDir, "events.ndjson")))
    .split("\n")
    .flatMap((line) => {
      try {
        return [JSON.parse(line) as { ts?: number; event?: string; type?: string }]
      } catch {
        return []
      }
    })
  return events.find((e) => e.event === "task_created")
}

/**
 * `plan draft` on a task in Plan whose `01-plan.md` lost its front matter: write the front matter a
 * new task has back above what the agent wrote (title from its heading, type from the task's
 * record), so the task is seen again. Returns the restored slug, or null when nothing was lost.
 */
export async function restoreLostIdentity(ctx: Ctx, repo: RepoRef): Promise<string | null> {
  const lost = await lostIdentity(ctx, repo)
  if (lost === null) return null
  const runtimeDir = taskRuntimeDir(ctx, repo.id, lost.slug)
  // Hard invariant: NEVER reconstruct a factory-v1 task as a v15 layout: "three" Plan!
  if (await isPinnedFactoryRuntime(ctx, runtimeDir)) return null
  if (await pastPlan(ctx, runtimeDir)) return null
  const file = join(repo.root, lost.path)
  const body = await ctx.fs.readFile(file)
  const created = await creationRecord(ctx, runtimeDir)
  const title = body.match(/^# (.+)$/m)?.[1]?.trim() || lost.slug
  const { answers } = placeFor(await readConfig(ctx), ctx.env)
  const frontmatter: Frontmatter = {
    answers,
    title,
    type: docTypeOf(created?.type),
    ui: false,
    overrides: [],
    stage: "plan",
    iterations: 0,
    gate: null,
    created: created?.ts ?? ctx.clock.now(),
    layout: LAYOUT,
  }
  await ctx.fs.writeFile(file, withFrontmatter(frontmatter, body))
  await appendEvent(ctx, { runtimeDir }, { event: "identity_restored" })
  return lost.slug
}
