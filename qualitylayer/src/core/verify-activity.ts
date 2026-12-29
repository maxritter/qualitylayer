import { join } from "node:path"
import type { Ctx } from "../ctx.ts"
import { type CheckRecord, latestRuns, readCheckRecords } from "./checks.ts"
import { currentBranch, headSha } from "./git/repo.ts"
import { type ErrorRow, liveDir } from "./live/record.ts"
import type { Task } from "./task/store.ts"

export type VerifyRevision = { head: string; branch?: string }
export type VerifyCheck = {
  command: string
  outcome: "passed" | "failed" | "not-run" | "timed-out" | "interrupted"
  exit: number | null
  /** Why the review opens with it red; the App takes it from the facts above the page. */
  why?: string
}
export type VerifyActivity = {
  projectChecks?: {
    at: number
    commands: VerifyCheck[]
    checked?: VerifyRevision
    checkout?: VerifyRevision
    candidate?: VerifyRevision
  }
  judgeRefusal?: { at: number; reason: string }
}

const readJson = <T>(ctx: Ctx, path: string): Promise<T | null> =>
  ctx.fs
    .readFile(path)
    .then((line) => JSON.parse(line) as T)
    .catch(() => null)

const cleanRevision = (head: unknown): head is string =>
  typeof head === "string" && /^[a-f0-9]{7,64}$/.test(head)

function checkOutcome(row: CheckRecord): VerifyCheck["outcome"] {
  if (row.timedOut) return "timed-out"
  if (!row.ran || row.notRun !== undefined) return "not-run"
  if (row.exit === null) return "interrupted"
  return row.exit === 0 ? "passed" : "failed"
}

async function projectCheckActivity(ctx: Ctx, task: Task, candidate: string | undefined) {
  const records = (await readCheckRecords(ctx, task)).filter((row) => row.scope === "all")
  const last = records.at(-1)
  if (!last) return undefined
  const commands = latestRuns(
    records.filter((row) => row.check === last.check && row.revision === last.revision),
  ).map((row) => ({ command: row.command, exit: row.exit, outcome: checkOutcome(row) }))
  // Legacy receipts only have the checked short revision. A content digest is not a commit.
  const checked = last.head ?? (/^[a-f0-9]{7,12}$/.test(last.revision) ? last.revision : null)
  const [head, branch] = await Promise.all([
    headSha(ctx, task.repoRoot).catch(() => null),
    currentBranch(ctx, task.repoRoot).catch(() => null),
  ])
  return {
    at: last.at,
    commands,
    ...(cleanRevision(checked)
      ? { checked: { head: checked, ...(last.branch ? { branch: last.branch } : {}) } }
      : {}),
    ...(cleanRevision(head) ? { checkout: { head, ...(branch ? { branch } : {}) } } : {}),
    ...(cleanRevision(candidate) ? { candidate: { head: candidate } } : {}),
  }
}

async function judgeRefusal(ctx: Ctx, task: Task, enteredAt: number) {
  const row = await readJson<ErrorRow>(ctx, join(liveDir(task.runtimeDir), "errors.json"))
  if (
    row === null ||
    row.at < enteredAt ||
    !/^verify judge(?: [^:]+)?:(?:wrong_checkout|state_mismatch)$/.test(row.kind)
  )
    return undefined
  return { at: row.at, reason: row.words }
}

export async function readVerifyActivity(
  ctx: Ctx,
  task: Task,
  _nativeSession: string | null,
  events: readonly Record<string, unknown>[],
  candidate: string | undefined,
): Promise<VerifyActivity> {
  const start = events.findLast((event) => event.to === "verify" && typeof event.ts === "number")
  const enteredAt = typeof start?.ts === "number" ? start.ts : 0
  const [projectChecks, refusal] = await Promise.all([
    projectCheckActivity(ctx, task, candidate),
    task.stage === "verify" ? judgeRefusal(ctx, task, enteredAt) : undefined,
  ])
  return {
    ...(projectChecks ? { projectChecks } : {}),
    ...(refusal ? { judgeRefusal: refusal } : {}),
  }
}
