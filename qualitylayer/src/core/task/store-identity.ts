import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { filesIn } from "../../files.ts"
import { type Frontmatter, parseDoc } from "../docs/frontmatter.ts"
import { EARLIER_IDENTITY_FILE, IDENTITY_FILE, isTaskFrontmatter } from "../docs/names.ts"
import { plansDir, type RepoRef, taskDir, taskRuntimeDir } from "../paths.ts"
import { documentsOf } from "./ended-round.ts"
import type { Stage } from "./machine.ts"
import { asRecorded } from "./overrides.ts"
import { STAGE_ORDER } from "./stages.ts"
import type { Task } from "./store.ts"
import { buildTaskFromFrontmatter } from "./store-from-frontmatter.ts"

export { lostIdentity, restoreLostIdentity } from "./store-lost-identity.ts"

const KNOWN_STAGES = new Set<string>(STAGE_ORDER)

/**
 * A task folder whose first document is there but whose front matter cannot be used: none, an
 * unclosed fence, or a stage this build does not know. Thrown only to readers that ask for it
 * (`strict`), which tell the person and the log; the CLI's own lookups still see no task.
 */
export class TaskUnreadable extends Error {
  override name = "TaskUnreadable"

  constructor(
    message: string,
    /** The file of the task folder to repair, and the text it was read with. */
    readonly file: string,
    readonly text: string,
  ) {
    super(message)
  }
}

export async function listTaskDirs(ctx: Ctx, dir: string): Promise<string[]> {
  if (!(await ctx.fs.exists(dir))) return []
  try {
    // Flat Pilot plans are discovered separately; only folders can hold current tasks.
    return (await ctx.fs.entries(dir))
      .filter((entry) => entry.kind === "directory")
      .map((entry) => entry.name)
      .sort((a, b) => a.localeCompare(b))
  } catch {
    return []
  }
}

function resolveStageFromFrontmatter(
  frontmatter: Frontmatter,
  identity: string,
  text: string,
  strict: boolean,
): { earlier: boolean; stage: Stage } | null {
  const earlier = identity === EARLIER_IDENTITY_FILE || !isTaskFrontmatter(frontmatter)
  if (earlier && typeof frontmatter.layout !== "string") return null
  const stored = typeof frontmatter.stage === "string" ? frontmatter.stage : null
  if (!earlier && (stored === null || !KNOWN_STAGES.has(stored))) {
    if (strict) throw new TaskUnreadable("the front matter names no known stage", identity, text)
    return null
  }
  const stage: Stage = earlier
    ? stored === "shipped"
      ? "shipped"
      : "abandoned"
    : (stored as Stage)
  return { earlier, stage }
}

async function taskFromReadme(
  ctx: Ctx,
  repo: Pick<RepoRef, "root" | "id">,
  slug: string,
  dir: string,
  strict = false,
): Promise<Task | null> {
  const files = await filesIn(ctx.fs, dir)
  const identity = files.includes(IDENTITY_FILE)
    ? IDENTITY_FILE
    : files.includes(EARLIER_IDENTITY_FILE)
      ? EARLIER_IDENTITY_FILE
      : null
  if (identity === null) return null
  const text = await ctx.fs.readFile(join(dir, identity))
  const { frontmatter } = parseDoc(text)
  if (frontmatter === null) {
    const why = /^---\r?\n/.test(text) ? "the front matter has no closing fence" : "no front matter"
    if (strict) throw new TaskUnreadable(why, identity, text)
    return null
  }
  const parsed = resolveStageFromFrontmatter(frontmatter, identity, text, strict)
  if (!parsed) return null
  const runtimeDir = taskRuntimeDir(ctx, repo.id, slug)
  const closingPending =
    !parsed.earlier &&
    parsed.stage === "shipped" &&
    (await ctx.fs.exists(join(runtimeDir, "closing-pending")))
  const stage: Stage = closingPending ? "verify" : parsed.stage
  const { earlier } = parsed
  const said = { frontmatter, stage, earlier, slug, repo, dir, runtimeDir }
  const task = buildTaskFromFrontmatter(said)
  return earlier ? task : asRecorded(ctx, task)
}

/** The task of one slug, or null. With `strict`, a folder with unusable front matter throws `TaskUnreadable`. */
export async function loadTask(
  ctx: Ctx,
  repo: RepoRef | Pick<RepoRef, "root" | "id">,
  slug: string,
  strict = false,
): Promise<Task | null> {
  return taskFromReadme(ctx, repo, slug, await documentsOf(ctx, repo, slug), strict)
}

/**
 * Every task of this repository visible from this checkout. A task folder that cannot be read is
 * left out (and handed to `onBroken`): one broken task never hides the others.
 */
export async function listTasks(
  ctx: Ctx,
  repo: RepoRef,
  onBroken?: (folder: string, error: unknown) => void,
): Promise<Task[]> {
  const tasks: Task[] = []
  for (const entry of await listTaskDirs(ctx, plansDir(repo.root))) {
    try {
      const task = await taskFromReadme(ctx, repo, entry, taskDir(repo.root, entry), true)
      if (task !== null) tasks.push(task)
    } catch (error) {
      onBroken?.(taskDir(repo.root, entry), error)
    }
  }
  return tasks
}
