// The task's code in the Plan's other repositories, file by file: what a reviewer reads there beside the
// task's own checkout, and what a pass was given on, so that a later edit there ends it like one here.

import { basename, join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { shellQuote } from "../shell.ts"
import type { Task } from "../task/store.ts"
import { productionSpecs, zPaths } from "./code-specs.ts"
import { fileRevision } from "./entry-revision.ts"
import { approvedCheckouts, type ExtraCheckout } from "./implement-repository.ts"
import { headSha } from "./repo.ts"
import { foreignEdits, ownEdits, toolHooksSeen } from "./session-edits.ts"
import { buildOwnPaths } from "./task-change.ts"
import { EMPTY_TREE } from "./workflow-net-patch.ts"

/**
 * The files of the task in one checkout, from its root; `base` is what their change is measured from.
 * `shared`: a folder the Plan names, where other people's work may stand beside the task's.
 */
export type SecondFiles = { root: string; base: string; shared: boolean; files: string[] }

/**
 * A worktree is the task's: all that changed there since its branch began. A folder the Plan names is
 * also worked in by others: what this task's sessions edited, or, where no hook saw them, everything
 * uncommitted that is not another task's.
 */
async function filesIn(
  ctx: Ctx,
  task: Task,
  checkout: ExtraCheckout,
  withoutTests: boolean,
): Promise<SecondFiles> {
  const { root } = checkout
  const shared = checkout.base === undefined
  // A repository without a commit yet has no HEAD: all of it is new.
  const base = checkout.base ?? ((await headSha(ctx, root)) === null ? EMPTY_TREE[40] : "HEAD")
  const list = async (args: string[], paths = ["."]) => {
    const specs = [...paths, ...productionSpecs([], withoutTests)]
    const { code, stdout, stderr } = await ctx.git.run(root, [...args, "-z", "--", ...specs])
    if (code !== 0) throw new Error(`Git could not list the change in ${root}: ${stderr.trim()}`)
    return zPaths(stdout)
  }
  if (shared && (await toolHooksSeen(ctx, task.runtimeDir))) {
    const edited = await ownEdits(ctx, checkout, task.slug)
    const kept = edited.map((path) => `:(literal)${path}`)
    const files = kept.length === 0 ? [] : await list(["ls-files", "--cached", "--others"], kept)
    return { root, base, shared, files }
  }
  const changed = [
    ...(await list(["diff", "--name-only", "--no-renames", "--no-ext-diff", base])),
    ...(await list(["ls-files", "--others", "--exclude-standard"])),
  ]
  if (!shared) return { root, base, shared, files: changed }
  const theirs = await foreignEdits(ctx, checkout, task.slug, changed, true)
  return { root, base, shared, files: changed.filter((path) => theirs[path] === undefined) }
}

/** The task's files in each checkout of the Plan's other repositories. */
export async function secondFiles(
  ctx: Ctx,
  task: Task,
  withoutTests = false,
): Promise<SecondFiles[]> {
  const checkouts = await approvedCheckouts(ctx, task)
  return Promise.all(checkouts.map((checkout) => filesIn(ctx, task, checkout, withoutTests)))
}

/** Each of those files, by its full path, with what it holds. */
export type SecondCode = Record<string, string>

export async function secondCode(ctx: Ctx, task: Task, withoutTests = false): Promise<SecondCode> {
  const code: SecondCode = {}
  for (const { root, files } of await secondFiles(ctx, task, withoutTests))
    for (const file of files) code[join(root, file)] = await fileRevision(ctx, join(root, file))
  return code
}

/**
 * The files there that no longer hold what `then` says, or are new since, named as Files names them. A
 * commit moves no byte, so it changes none. A record that kept nothing of them says nothing.
 */
export async function secondMoved(
  ctx: Ctx,
  task: Task,
  then: SecondCode | undefined,
  withoutTests = false,
): Promise<string[]> {
  if (then === undefined) return []
  const roots = (await approvedCheckouts(ctx, task)).map(({ root }) => root)
  const now = await secondCode(ctx, task, withoutTests).catch(() => null)
  // What cannot be read cannot be said to stand.
  if (now === null) return roots.map((root) => basename(root))
  for (const path of Object.keys(then)) now[path] ??= await fileRevision(ctx, path)
  return Object.keys(now)
    .filter((path) => now[path] !== then[path])
    .map((path) => {
      const root = roots.find((each) => path.startsWith(join(each, "/")))
      return root === undefined ? path : `${basename(root)}/${path.slice(root.length + 1)}`
    })
    .sort((a, b) => a.localeCompare(b))
}

/** What a reviewer reads beside the task's own checkout; null when the change is all there. */
export async function secondChangesSection(ctx: Ctx, task: Task): Promise<string | null> {
  const lines = (await secondFiles(ctx, task).catch(() => []))
    .filter(({ files }) => files.length > 0)
    .map(({ root, base, shared, files }) => {
      const git = `git -C ${shellQuote(root)}`
      const only = shared ? ` -- ${files.map(shellQuote).join(" ")}` : ""
      return `- \`${root}\`: \`${git} diff ${base}${only}\`, and its new files, \`${git} ls-files --others --exclude-standard${only}\``
    })
  if (lines.length === 0) return null
  return `## The change in the Plan's other repositories\n\nThe same change continues here. Review it with the rest:\n\n${lines.join("\n")}`
}

/** Whether nothing was changed, here and in the Plan's other repositories: a report, or nothing to do. */
export async function holdsNothing(ctx: Ctx, task: Task): Promise<boolean> {
  if ((await buildOwnPaths(ctx, task))?.length !== 0) return false
  return (await secondFiles(ctx, task)).every(({ files }) => files.length === 0)
}
