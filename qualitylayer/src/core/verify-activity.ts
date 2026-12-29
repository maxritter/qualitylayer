import type { Ctx } from "../ctx.ts"
import { type CheckRecord, latestRuns, readCheckRecords } from "./checks.ts"
import { currentBranch, headSha } from "./git/repo.ts"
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
  }
}

const cleanRevision = (head: unknown): head is string =>
  typeof head === "string" && /^[a-f0-9]{7,64}$/.test(head)

function checkOutcome(row: CheckRecord): VerifyCheck["outcome"] {
  if (row.timedOut) return "timed-out"
  if (!row.ran || row.notRun !== undefined) return "not-run"
  if (row.exit === null) return "interrupted"
  return row.exit === 0 ? "passed" : "failed"
}

async function projectCheckActivity(ctx: Ctx, task: Task) {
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
  }
}

export async function readVerifyActivity(ctx: Ctx, task: Task): Promise<VerifyActivity> {
  const projectChecks = await projectCheckActivity(ctx, task)
  return projectChecks ? { projectChecks } : {}
}
