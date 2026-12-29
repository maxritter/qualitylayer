import { realpathSync } from "node:fs"
import { join } from "node:path"
import { type Ctx, err, type Result } from "../../ctx.ts"
import { resolveRepo } from "../paths.ts"
import { canonicalPath } from "../platform.ts"
import { isArchived } from "../task/archive.ts"
import { sessionKey } from "../task/binding.ts"
import { parseStart } from "../task/intake.ts"
import { loadTask, readmeFrontmatter } from "../task/store.ts"
import { runBriefsDirectory, taskBriefsDirectory } from "./bind-briefs.ts"
import type { RunRecord } from "./contracts.ts"

async function isRegisteredCheckout(
  ctx: Ctx,
  repo: { id: string; root: string },
  current: RunRecord,
  expected: string,
): Promise<boolean> {
  const checkout = current.sourceCheckout ?? current.cwd
  const registered = await ctx.fs
    .readFile(join(ctx.home, "projects", repo.id, "project.json"))
    .then((text) => JSON.parse(text) as { paths?: unknown })
    .catch(() => null)
  let sameCheckout = false
  try {
    sameCheckout =
      canonicalPath(realpathSync(repo.root)) === canonicalPath(realpathSync(current.cwd))
  } catch {
    sameCheckout = false
  }
  const matchesRepo = !expected.includes("~") || expected.split("~")[0] === repo.id
  const pathListed =
    Array.isArray(registered?.paths) &&
    registered.paths.some(
      (path) => typeof path === "string" && canonicalPath(path) === canonicalPath(checkout),
    )
  if (!sameCheckout || !matchesRepo || !pathListed) return false
  return (await ctx.fs.exists(checkout)) && (await ctx.fs.exists(current.cwd))
}

export async function isClosedBoundTask(ctx: Ctx, expected: string): Promise<boolean> {
  const repo = await resolveRepo(ctx)
  if (!repo.ok) return false
  const slug = expected.split("~").at(-1) ?? expected
  const bound = await loadTask(ctx, repo.data, slug)
  if (!bound) return true
  return bound.stage === "abandoned" || (await isArchived(ctx, bound))
}

export async function effectiveExpectedTask(
  ctx: Ctx,
  current: RunRecord,
  allowRebindFromClosed: boolean,
): Promise<string | undefined> {
  const raw = current.task ?? (current.purpose.kind === "task" ? current.purpose.task : undefined)
  if (!raw || !allowRebindFromClosed) return raw
  return (await isClosedBoundTask(ctx, raw)) ? undefined : raw
}

export async function verifyBoundTaskCheckout(
  ctx: Ctx,
  current: RunRecord,
  expected: string,
): Promise<Result<true>> {
  const repo = await resolveRepo(ctx)
  const slug = expected.split("~").at(-1) ?? expected
  if (!repo.ok || !(await isRegisteredCheckout(ctx, repo.data, current, expected)))
    return err({
      code: "no_task",
      message: `The checkout for task ${slug} is unavailable or unverified. Explain this to the person and end your turn cleanly; do not archive tasks, edit .qualitylayer files, or switch tasks.`,
    })
  const bound = await loadTask(ctx, repo.data, slug)
  if (!bound)
    return err({
      code: "no_task",
      message: `Task ${slug} is no longer in this checkout (it may have been removed). Explain this to the person and end your turn cleanly so they can restore it or start a new task in the App.`,
    })
  if (await isArchived(ctx, bound))
    return err({
      code: "no_task",
      message: `Task ${slug} is archived. Explain this to the person and end your turn cleanly so they can restore it in the App before continuing.`,
    })
  return { ok: true, data: true }
}

export async function isTerminalPlanner(
  ctx: Ctx,
  current: RunRecord,
  expected: string | undefined,
  args: string[],
): Promise<boolean> {
  if (current.purpose.kind !== "terminal" || !expected || args.includes("--implement")) return false
  const repo = await resolveRepo(ctx)
  const task = repo.ok
    ? await loadTask(ctx, repo.data, expected.split("~").at(-1) ?? expected)
    : null
  if (task?.stage !== "plan") return false
  if (expected !== task.slug && expected !== `${task.repoId}~${task.slug}`) return false
  return (await readmeFrontmatter(ctx, task)).startup_owner === sessionKey(ctx.env)
}

export function checkBoundTaskArgs(
  ctx: Ctx,
  expected: string | undefined,
  explicitTask: string | undefined,
  args: string[],
): Result<true> {
  if (!expected) return { ok: true, data: true }
  const slug = expected.split("~").at(-1)
  const selected = ctx.env.get("QUALITYLAYER_TASK")
  if (selected && selected !== expected && selected !== slug)
    return err({
      code: "bad_args",
      message: `This session is bound to ${slug}, not ${selected}. Ask the person to open ${selected} in its own session instead of archiving or shifting ownership.`,
    })
  if (explicitTask !== undefined && explicitTask !== expected && explicitTask !== slug)
    return err({
      code: "bad_args",
      message: `This session is bound to ${slug}, not ${explicitTask}. Ask the person to open ${explicitTask} in its own session instead of archiving or shifting ownership.`,
    })
  if (parseStart(args.join(" ").replace(/^[/$](?:qualitylayer|ql)\s*/i, "")))
    return err({
      code: "bad_args",
      message: `This session is already bound to ${slug}; ask the person to start a new task in a fresh session instead of archiving this one.`,
    })
  return { ok: true, data: true }
}

export async function resolveManagedBriefsDir(
  ctx: Ctx,
  current: RunRecord,
  expected: string | undefined,
): Promise<Result<string | undefined>> {
  if (current.purpose.kind === "new-task")
    return { ok: true, data: await runBriefsDirectory(ctx, current.id) }
  if (current.purpose.kind !== "task" || !expected) return { ok: true, data: undefined }
  const repo = await resolveRepo(ctx)
  const task = repo.ok
    ? await loadTask(ctx, repo.data, expected.split("~").at(-1) ?? expected)
    : null
  if (!task) return err({ code: "bad_args", message: "The run's bound task could not be found." })
  if (expected !== task.slug && expected !== `${task.repoId}~${task.slug}`)
    return err({
      code: "bad_args",
      message: "The generated inputs must belong to this run's task.",
    })
  return { ok: true, data: await taskBriefsDirectory(ctx, task) }
}

/** Check whether a planning run may promote in-place or must refuse `--implement`. */
export async function checkPlanningBuildEntry(
  ctx: Ctx,
  current: RunRecord,
  expected: string | undefined,
  args: string[],
  tryPromote: (ctx: Ctx, run: RunRecord, expected: string | undefined) => Promise<boolean>,
): Promise<Result<boolean>> {
  const planningOnly =
    (current.purpose.kind === "task" && current.purpose.phase === "planning") ||
    (current.purpose.kind === "new-task" && current.allocatedTask === true) ||
    (await isTerminalPlanner(ctx, current, expected, args))
  if (!planningOnly || !args.includes("--implement")) return { ok: true, data: planningOnly }
  if (await tryPromote(ctx, current, expected)) return { ok: true, data: false }
  const awaitingFresh = current.pendingHandover?.mode === "fresh" && !current.pendingHandover.error
  return err({
    code: "bad_args",
    message: awaitingFresh
      ? "A fresh build session is queued to start as soon as this planning turn ends. End your turn."
      : "This run is for planning. Start the approved build from this task's Agent panel in the App.",
  })
}
