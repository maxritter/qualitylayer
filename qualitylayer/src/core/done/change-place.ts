// Where a task's change lies. `done` takes a task along to the checkout its session works in, and only
// where the change is there too: elsewhere it would check, and show the person, a change that is not.

import { join } from "node:path"
import { type Ctx, ok, type Result } from "../../ctx.ts"
import { buildBase } from "../git/base.ts"
import { fileRevision } from "../git/entry-revision.ts"
import { committedByTask, toolHooksSeen } from "../git/session-edits.ts"
import { buildOwnPaths, editedByTask, taskFiles } from "../git/task-change.ts"
import { foreignBuildLead, foreignLeadRefusal } from "../handoff/outside-actions.ts"
import { refused } from "../next/refusal.ts"
import { shellQuote } from "../shell.ts"
import { gitRows } from "../ship/change-paths.ts"
import { names } from "../ship/commit-stopped.ts"
import type { Task } from "../task/store.ts"

/** What `root` holds otherwise than the task's base, committed or not. */
async function changedIn(ctx: Ctx, task: Task, root: string): Promise<Set<string>> {
  const base = await buildBase(ctx, { ...task, repoRoot: root }).catch(() => null)
  const rows = await Promise.all([
    gitRows(ctx, root, ["diff", "--name-only", "--no-renames", "-z", base ?? "HEAD"]),
    gitRows(ctx, root, ["ls-files", "--others", "--exclude-standard", "-z"]),
  ])
  return new Set(rows.flatMap((each) => each ?? []))
}

/** The files of the change that `root` holds otherwise: `missing` there, or worked on there on its own. */
async function leftBehind(ctx: Ctx, task: Task, root: string) {
  const own = (await buildOwnPaths(ctx, task)) ?? (await taskFiles(ctx, task)).own
  const here = await changedIn(ctx, task, root)
  const same = await Promise.all(
    own.map(async (path) => {
      const [there, now] = await Promise.all(
        [task.repoRoot, root].map((at) => fileRevision(ctx, join(at, path))),
      )
      return there === now
    }),
  )
  const other = own.filter((_, at) => !same[at])
  return {
    missing: other.filter((path) => !here.has(path)),
    differs: other.filter((path) => here.has(path)),
  }
}

/** Refuses a build another session leads while that one still runs; one that ended passes it on. */
export async function ledElsewhere(ctx: Ctx, task: Task): Promise<Result<never> | null> {
  const lead = await foreignBuildLead(ctx, task)
  return lead === null
    ? null
    : foreignLeadRefusal(
        `The build of ${task.slug} runs in ${lead.place}, which finishes it.`,
        task.slug,
        "where the task stands",
      )
}

/**
 * Whether `done` may take the task along to `root`: nobody else leads it, and its change is there. `say`
 * hears what stays behind where both checkouts worked on the same file.
 */
export async function mayMoveTo(
  ctx: Ctx,
  task: Task,
  root: string,
  say: (words: string) => void = () => {},
): Promise<Result<unknown>> {
  const led = await ledElsewhere(ctx, task)
  if (led !== null) return led
  const { missing: behind, differs } = await leftBehind(ctx, task, root)
  if (differs.length > 0)
    say(
      `The task goes on in this checkout. Another version of its change stays in ${task.repoRoot}: ${names(differs)}. See that nothing in it is missing here, and tell the person if something is.`,
    )
  if (behind.length === 0) return ok(true)
  return refused(
    `The change of ${task.slug} is in ${task.repoRoot} (${names(behind)}), and this checkout does not hold it.`,
    [
      {
        what: "the change finished where it is",
        move: `cd ${shellQuote(task.repoRoot)} && qualitylayer done`,
      },
      {
        what: "the task here instead, once the person wants its build here",
        move: `qualitylayer task takeover ${task.slug}`,
      },
    ],
    "wrong_checkout",
  )
}

/**
 * Said when nothing in the task's checkout is known to be the task's: only commits its sessions, whose
 * hooks were seen, did not make. The build then stands elsewhere, and the checks here read other work.
 */
export async function onlyOthersWork(ctx: Ctx, task: Task): Promise<string | null> {
  if (task.stage !== "implement" || !(await toolHooksSeen(ctx, task.runtimeDir))) return null
  const changed = (await buildOwnPaths(ctx, task)) ?? []
  if (changed.length === 0 || (await taskFiles(ctx, task)).own.length > 0) return null
  const edited = new Set(await editedByTask(ctx, task))
  if (changed.some((path) => edited.has(path))) return null
  if (await committedByTask(ctx, task.repoId, task.slug)) return null
  return `What is checked here are commits this task's sessions did not make (${names(changed)}). If its change is in another checkout, run \`qualitylayer task takeover ${task.slug}\` there, then \`qualitylayer done\`.`
}
