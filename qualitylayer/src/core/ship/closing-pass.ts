import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import type { PassJudgedOn } from "../proof-words.ts"
import { type Task, taskDocPath } from "../task/store.ts"
import { passStanding } from "../verification.ts"

/**
 * What the judge's pass covers when the approval is applied: the approved code (`stands`), or an
 * earlier commit, named so the record and the pull request do not claim the approved code passed.
 */
export type ClosingPass = { stands: true } | ({ stands: false } & PassJudgedOn)

/**
 * What the closing record says of the pass to whoever reads the task afterwards (the App's Review
 * header): whether it covers the approved code, the commit it was given on, and how many commits
 * followed that one up to the approved head. Null when the task has no closing record on disk.
 */
export type ClosedPass = {
  stands: boolean
  commit: string | null
  after: number
  /** False where the Plan or its review moved and the code did not. */
  code?: false
}

export function closingReadyPath(task: Pick<Task, "runtimeDir">): string {
  return join(task.runtimeDir, "closing-ready.json")
}

/** Where the pull request description lives: the task's Verify file. The Cockpit and `gh` read the same file. */
export function descriptionPath(task: Pick<Task, "dir" | "runtimeDir">): string {
  return taskDocPath(task, "verify")
}

export async function readClosedPass(
  ctx: Ctx,
  task: Pick<Task, "runtimeDir">,
): Promise<ClosedPass | null> {
  try {
    if (!(await ctx.fs.exists(closingReadyPath(task)))) return null
    const ready = JSON.parse(await ctx.fs.readFile(closingReadyPath(task))) as {
      closing?: unknown
      pass?: ClosingPass & { after?: number }
    }
    if (ready.closing === undefined) return null
    const pass = ready.pass
    if (pass === undefined || pass.stands) return { stands: true, commit: null, after: 0 }
    return {
      stands: false,
      commit: pass.commit,
      after: typeof pass.after === "number" ? pass.after : 0,
      ...(pass.code === false ? { code: false as const } : {}),
    }
  } catch {
    return null
  }
}

/** The commits from the one the passes were given on up to the approved head; 0 when git cannot say. */
export async function commitsAfter(
  ctx: Ctx,
  task: Task,
  commit: string | null,
  approvedHead: string | undefined,
): Promise<number> {
  if (commit === null || commit === "") return 0
  try {
    const head = approvedHead !== undefined && approvedHead !== "" ? approvedHead : "HEAD"
    const counted = await ctx.git.run(task.repoRoot, ["rev-list", "--count", `${commit}..${head}`])
    const n = counted.code === 0 ? Number(counted.stdout.trim()) : Number.NaN
    return Number.isInteger(n) && n > 0 ? n : 0
  } catch {
    return 0
  }
}

/** What a pass that no longer stands was given on: the code as `done` found it, or an earlier Plan. */
export const judgedOn = (codeSaid: boolean): PassJudgedOn => ({ commit: null, code: codeSaid })

/** The pass as the task's own records give it, for a close whose caller did not read it. */
export async function passOf(ctx: Ctx, task: Task): Promise<ClosingPass> {
  try {
    const pass = await passStanding(ctx, task)
    if (pass.stands) return { stands: true }
    const said = pass.moved.some((words) => /^The code\b/.test(words))
    return { stands: false, ...judgedOn(said) }
  } catch {
    return { stands: false, commit: null, code: true }
  }
}
