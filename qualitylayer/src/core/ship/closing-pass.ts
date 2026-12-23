import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { parseIterations, verifyLogPath } from "../docs/build-log.ts"
import { fillMarkers, markerKey } from "../docs/markers.ts"
import { folderDoc } from "../docs/names.ts"
import { fingerprint, readPagesRecord, withPagesLock, writePagesRecord } from "../pages/record.ts"
import { codeLineJudgedOn } from "../pages/sections/review.ts"
import type { PassJudgedOn } from "../proof-words.ts"
import { type Task, taskDocPath } from "../task/store.ts"
import { passStanding, readAssignment } from "../verification.ts"
import { codeMoved } from "../verification-moves.ts"
import type { Assignment } from "../verification-types.ts"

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

const shortCommit = (head: string | undefined): string | null =>
  head !== undefined && head !== "" ? head.slice(0, 7) : null

/**
 * The last judgement that finished with a pass. The current receipt when its judge ruled pass (a pass
 * withdrawn since was still given on it). Otherwise the latest passing round in the Verify record, by
 * the assignment it was handed out under. A judge that was handed a commit and has not ruled checked
 * nothing, so it is never this one. Null when no judgement passed, or it is not on record.
 */
async function lastPassed(ctx: Ctx, task: Task): Promise<Assignment | null> {
  const receipt = await readAssignment(ctx, task).catch(() => null)
  if (receipt?.result === "pass") return receipt
  try {
    const log = verifyLogPath(task)
    if (!(await ctx.fs.exists(log))) return null
    const passed = parseIterations(await ctx.fs.readFile(log)).findLast(
      // A round written under the current receipt is not finished: its verdict was not taken yet.
      (round) => round.result === "pass" && round.assignment !== receipt?.id,
    )
    const id = passed?.assignment
    if (id === undefined || !/^[A-Za-z0-9-]+$/.test(id)) return null
    const archived = JSON.parse(
      await ctx.fs.readFile(join(task.runtimeDir, "judgements", `${id}.json`)),
    ) as Assignment
    return archived.id === id && typeof archived.head === "string" ? archived : null
  } catch {
    return null
  }
}

/**
 * What passes that no longer stand were given on. While the change is checked again the pass rule only
 * says that this round has none yet, so the code is compared with the judgement that did pass.
 */
export async function judgedOn(ctx: Ctx, task: Task, codeSaid: boolean): Promise<PassJudgedOn> {
  const passed = await lastPassed(ctx, task)
  const moved =
    codeSaid ||
    (passed !== null && (await codeMoved(ctx, task, passed).catch(() => "unknown")) !== null)
  return { commit: shortCommit(passed?.head), code: moved }
}

/** The pass as the task's own records give it, for a close whose caller did not read it. */
export async function passOf(ctx: Ctx, task: Task): Promise<ClosingPass> {
  try {
    const pass = await passStanding(ctx, task)
    if (pass.stands) return { stands: true }
    const said = pass.moved.some((words) => /^The code\b/.test(words))
    return { stands: false, ...(await judgedOn(ctx, task, said)) }
  } catch {
    return { stands: false, commit: null, code: true }
  }
}

function rewriteCodeMarkers(
  text: string,
  judged: PassJudgedOn,
): { next: string; said: Record<string, string> } {
  const said: Record<string, string> = {}
  const next = fillMarkers(text, (marker) => {
    if (marker.name !== "code") return null
    const written = codeLineJudgedOn(marker.fallback, judged)
    if (written === marker.fallback) return null
    said[markerKey(marker)] = fingerprint(written)
    return written
  })
  return { next, said }
}

/**
 * The Verify file's Code line, said with the commit the passes were judged on. The line was
 * written while the person reviewed; the pull request's body is exported from this document.
 * Never fails the close.
 */
export async function nameJudgedCommit(ctx: Ctx, task: Task, judged: PassJudgedOn): Promise<void> {
  const path = descriptionPath(task)
  try {
    if (!(await ctx.fs.exists(path))) return
    await withPagesLock(ctx, task.runtimeDir, async () => {
      const text = await ctx.fs.readFile(path)
      const { next, said } = rewriteCodeMarkers(text, judged)
      if (next === text) return
      await ctx.fs.writeFile(path, next)
      // The line stays QualityLayer's own text: a later refresh in Verify writes it from the state again.
      const record = await readPagesRecord(ctx, task.runtimeDir)
      const doc = folderDoc("verify")
      if (record[doc] === undefined) return
      record[doc] = { ...record[doc], ...said }
      await writePagesRecord(ctx, task.runtimeDir, record)
    })
  } catch {
    // The closing record still says `approved`; the line is written at the next close.
  }
}
