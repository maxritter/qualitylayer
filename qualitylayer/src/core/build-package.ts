// What each reader of a task gets: one table names, for every agent that works from the task
// folder, the step files and agents' files its job needs, in reading order, and the rest as
// readable on demand. Every way an agent is started prints its list from here, so no agent works
// from memory or from the conversation (agent-files.html, *Who reads what*).

import { join } from "node:path"
import type { Ctx } from "../ctx.ts"
import { materializeChecksRecord } from "./check-receipts.ts"
import { agentFileOf, CHECKS_RECORD, type DocRole } from "./docs/names.ts"
import { type ReaderPage, readerPages } from "./stop/readers.ts"
import { type Task, taskDocPath } from "./task/store.ts"

export type ReaderRole =
  /** Another agent's second opinion on the Plan. */
  | "secondPlan"
  /** Another agent's second opinion on the change once Verify has recorded its checks. */
  | "secondVerify"
  /** The final approval's context: the person's review in Verify. */
  | "review"

export type ReaderPackage = {
  /** Read these in full before working. */
  read: string[]
  /** Open these only when the job needs them. */
  onDemand: string[]
}

/** A step's file, or the agents' file of the same step. */
type Doc = DocRole | `agents:${DocRole}`
const pair = (role: DocRole): Doc[] => [role, `agents:${role}`]

/**
 * The table. The Plan is the one file the jobs after it read; the task cards are in Implement's
 * agents' file, beside the build's notes. Nobody reads Verify's people's file, which QualityLayer
 * writes for people. An agents' file stands right after its step file; where the two differ the
 * step file wins.
 */
const READING: Record<ReaderRole, { read: Doc[]; onDemand: Doc[] }> = {
  secondPlan: { read: pair("plan"), onDemand: [] },
  secondVerify: {
    read: [...pair("plan"), "agents:implement"],
    onDemand: ["implement", "agents:verify"],
  },
  review: {
    read: ["plan", "agents:implement"],
    onDemand: ["implement", "agents:verify"],
  },
}

/** The drawn pages a reader works from: the one the person approved, and the one of the result. */
const PAGES: Partial<Record<ReaderRole, readonly ReaderPage[]>> = {
  secondPlan: ["plan"],
  secondVerify: ["plan", "result"],
  review: ["plan", "result"],
}

const pathOf = (task: Task, doc: Doc): string =>
  doc.startsWith("agents:")
    ? join(task.dir, agentFileOf(doc.slice("agents:".length) as DocRole))
    : taskDocPath(task, doc as DocRole)

/**
 * The documents one reader gets, those not written yet left out.
 */
export async function readerPackage(
  ctx: Ctx,
  role: ReaderRole,
  task: Task,
): Promise<ReaderPackage> {
  if (task.type === "chat" || task.type === "review")
    return { read: [taskDocPath(task, "plan")], onDemand: [] }
  const existing = async (paths: string[]) => {
    const out: string[] = []
    for (const path of new Set(paths)) if (await ctx.fs.exists(path)) out.push(path)
    return out
  }
  const table = READING[role]
  const read = table.read.map((doc) => pathOf(task, doc))
  const chosen = [...read, ...(await readerPages(ctx, task, PAGES[role] ?? []))]
  const optional = table.onDemand.map((doc) => pathOf(task, doc))
  const readsBuild = table.read.includes("agents:implement")
  if (readsBuild || table.onDemand.includes("agents:implement")) {
    const checks = await materializeChecksRecord(ctx, task).catch(() => null)
    if (checks !== null) (readsBuild ? chosen : optional).push(join(task.dir, CHECKS_RECORD))
  }
  return {
    read: await existing(chosen),
    onDemand: await existing(optional.filter((path) => !chosen.includes(path))),
  }
}

/** The documents in reading order, for a reply's `context`: what the reader takes in first. */
export async function contextOf(ctx: Ctx, role: ReaderRole, task: Task): Promise<string[]> {
  return (await readerPackage(ctx, role, task)).read
}
