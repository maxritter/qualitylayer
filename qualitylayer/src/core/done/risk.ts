// What in a change asks for somebody who did not write it: a place that is sensitive, or its size.

import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { agentControlPaths } from "../code-quality/scanners/agent-controls.ts"
import { buildBase } from "../git/base.ts"
import { taskFiles } from "../git/task-change.ts"
import { isGeneratedPath } from "../review/generated.ts"
import type { Task } from "../task/store.ts"
import { planIsRisky } from "../task-flow.ts"
import { besideCode, type Files, filesNow, sensitivePath } from "./reviews.ts"

const FILES_MAX = 8
const LINES_MAX = 400

/** What makes a change big: the code somebody wrote, without tests, docs and generated files. */
const sized = (path: string): boolean => !besideCode(path) && !isGeneratedPath(path)

/** Lines added and removed in `paths`, a new file's whole; null when git cannot say. */
async function changedLines(ctx: Ctx, task: Task, paths: string[]): Promise<number | null> {
  const base = await buildBase(ctx, task).catch(() => null)
  if (base === null) return null
  const run = await ctx.git.run(
    task.repoRoot,
    ["diff", "--numstat", "--no-renames", base, "--", ...paths.map((path) => `:(literal)${path}`)],
    { fresh: true },
  )
  if (run.code !== 0) return null
  const counted = new Map(
    run.stdout.split("\n").flatMap((line): [string, number][] => {
      const [added, removed, path] = line.split("\t")
      return path === undefined ? [] : [[path, (Number(added) || 0) + (Number(removed) || 0)]]
    }),
  )
  let lines = 0
  for (const path of paths) {
    const known = counted.get(path)
    const text =
      known === undefined ? await ctx.fs.readFile(join(task.repoRoot, path)).catch(() => "") : ""
    lines += known ?? text.split("\n").length
  }
  return lines
}

/** What makes these files large, by their number or their lines; null where neither does. */
async function largeBy(ctx: Ctx, task: Task, paths: readonly string[]): Promise<string | null> {
  const code = paths.filter(sized)
  if (code.length > FILES_MAX) return `${code.length} files changed`
  const local = code.filter((path) => !path.startsWith("/"))
  const lines = local.length === 0 ? 0 : await changedLines(ctx, task, local)
  return lines !== null && lines > LINES_MAX ? `${lines} lines changed` : null
}

/**
 * Whether what came after a reading is large by itself, by the same measure: that many files moved, or
 * files that joined the change since hold that many lines.
 */
export async function grewLarge(ctx: Ctx, task: Task, read: Files, now: Files): Promise<boolean> {
  const moved = Object.keys(now).filter((path) => read[path] !== now[path])
  if (moved.filter(sized).length > FILES_MAX) return true
  const joined = moved.filter((path) => read[path] === undefined)
  return (await largeBy(ctx, task, joined)) !== null
}

/** Why someone who did not write the change reads it under Automatic; null when nobody has to. */
export async function reasonOf(
  ctx: Ctx,
  task: Task,
): Promise<{ why: string; risky: boolean } | null> {
  // What the agent left out is weighed too: leaving a file out is no way past a reviewer.
  const left = (await taskFiles(ctx, task)).out.filter(({ as }) => as === "left")
  const files = [...Object.keys(await filesNow(ctx, task)), ...left.map(({ path }) => path)]
  const controls = agentControlPaths(files)
  const sensitive = files.find(sensitivePath)
  if (controls.length > 0)
    return { why: `\`${controls[0]}\` steers an agent, a hook or CI`, risky: true }
  if (sensitive !== undefined) return { why: `\`${sensitive}\` is a sensitive place`, risky: true }
  if (await planIsRisky(ctx, task)) return { why: "the plan names a trust boundary", risky: true }
  const why = await largeBy(ctx, task, files)
  return why === null ? null : { why, risky: false }
}

/** The same rule for paths alone, as a factory's own reviews weigh them under Automatic. */
export const largeOrSensitive = (paths: readonly string[]): boolean =>
  paths.some(sensitivePath) || paths.filter(sized).length > FILES_MAX

export const changeIsRisky = async (ctx: Ctx, task: Task): Promise<boolean> =>
  (await reasonOf(ctx, task))?.risky === true
