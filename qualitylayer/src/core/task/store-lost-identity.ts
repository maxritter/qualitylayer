import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { readConfig } from "../config.ts"
import { type Frontmatter, parseDoc, withFrontmatter } from "../docs/frontmatter.ts"
import { FACTORY_LAYOUT, IDENTITY_FILE, LAYOUT } from "../docs/names.ts"
import { factoryLockPath } from "../factory-runtime/paths.ts"
import { plansDir, type RepoRef, taskDir, taskRuntimeDir } from "../paths.ts"
import { shellQuote } from "../shell.ts"
import { placeFor } from "./answers.ts"
import { boundSlug, sessionKey } from "./binding.ts"
import { taskTypeOf } from "./kinds.ts"
import { listTaskDirs } from "./store-identity.ts"
import { appendEvent, readSession } from "./store-session.ts"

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
  return (await writtenOver(ctx, repo)) ?? (await builtElsewhere(ctx, repo))
}

const namedTask = (ctx: Ctx, repo: RepoRef) => {
  const key = sessionKey(ctx.env)
  return ctx.env.get("QUALITYLAYER_TASK") || (key !== null ? boundSlug(ctx, repo.id, key) : null)
}

/** The other checkout of this repository a task lives in; null when it is here, or in none. */
export async function otherCheckoutOf(
  ctx: Ctx,
  repo: RepoRef,
  slug: string,
): Promise<string | null> {
  if (await ctx.fs.exists(taskDir(repo.root, slug))) return null
  const session = await readSession(ctx, { runtimeDir: taskRuntimeDir(ctx, repo.id, slug) })
  const checkout = session?.checkout ?? repo.root
  const there = await ctx.fs.exists(join(taskDir(checkout, slug), IDENTITY_FILE))
  return checkout !== repo.root && there ? checkout : null
}

/** The task this session works on, when it lives in another checkout of this repository. */
async function builtElsewhere(ctx: Ctx, repo: RepoRef): Promise<LostIdentity | null> {
  const slug = namedTask(ctx, repo)
  const checkout = slug ? await otherCheckoutOf(ctx, repo, slug) : null
  if (!slug || checkout === null) return null
  return {
    slug,
    path: join(taskDir(checkout, slug), IDENTITY_FILE),
    message: `Task ${slug} lives in ${checkout}: run its commands there. If its change is in this checkout, \`qualitylayer task takeover ${slug}\` here brings the task to it.`,
    move: `cd ${shellQuote(checkout)} && qualitylayer next`,
  }
}

async function writtenOver(ctx: Ctx, repo: RepoRef): Promise<LostIdentity | null> {
  const lost: string[] = []
  for (const slug of await listTaskDirs(ctx, plansDir(repo.root))) {
    const file = join(taskDir(repo.root, slug), IDENTITY_FILE)
    if (!(await ctx.fs.exists(file))) continue
    if (!(await ctx.fs.exists(join(taskRuntimeDir(ctx, repo.id, slug), "events.ndjson")))) continue
    if (parseDoc(await ctx.fs.readFile(file)).frontmatter === null) lost.push(slug)
  }
  const named = namedTask(ctx, repo)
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
  const lost = await writtenOver(ctx, repo)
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
    type: taskTypeOf(created?.type),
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
