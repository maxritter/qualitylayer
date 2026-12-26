// `landing.json` in a shipped task's runtime folder (core/ship/landing.ts): what the approval covered,
// the person's later approvals, and how the task landed, recorded once. Every change reads the record
// again under one lock, so detection, Mark as merged, Approve change and a new approval never write
// over each other.

import { createHash, randomUUID } from "node:crypto"
import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import type { Task } from "../task/store.ts"
import { type ApprovedChange, changeOf } from "./approved-change.ts"

/** `legacy`: a task shipped before this record, whose approved head cannot be read. */
export type LandedHow = "pull-request" | "contains" | "same-tree" | "person" | "legacy"

type RecordedHow = Exclude<LandedHow, "legacy">

export type LandingRecord = {
  cycle?: string
  approvedHead: string
  base: string | null
  branch: string | null
  approvals: { sha: string; at: number; scope?: { from: string; to: string } }[]
  markedFrom?: { from: string; to: string }
  /**
   * Whether the approved head holds the work, and the approved files no commit held then. A record an
   * earlier version wrote has none: `corrected` (landing-corrected.ts) reads it once and adds it.
   */
  change?: ApprovedChange
  landed: null | { how: RecordedHow; at: number }
  /** The base tips and branch tip the last detection saw land nothing; detection skips while they hold. */
  checked?: string
  /**
   * Commits `commit fix` made for this task after its approval, oldest first. A task built on its base
   * has no branch of its own: these are how its later changes are told from everyone else's.
   */
  own?: string[]
}

type Folder = Pick<Task, "runtimeDir">

const RECORDED_HOWS: ReadonlySet<RecordedHow> = new Set([
  "pull-request",
  "contains",
  "same-tree",
  "person",
])

export const landingPath = (task: Folder) => join(task.runtimeDir, "landing.json")

/** Left by the close when the record could not be written: this task is not one from before it. */
export const unknownPath = (task: Folder) => join(task.runtimeDir, "landing-unknown")

/** The displayed approval, including a failed-record cycle, is the action's authority witness. */
export async function landingScope(
  ctx: Ctx,
  task: Folder,
  record: LandingRecord | null,
): Promise<string> {
  const unknown = await ctx.fs.readFile(unknownPath(task)).catch(() => "")
  return createHash("sha256")
    .update(
      JSON.stringify([
        task.runtimeDir,
        record?.cycle ?? null,
        record?.approvedHead ?? null,
        record?.base ?? null,
        record?.branch ?? null,
        Object.entries(record?.change?.open ?? {}),
        unknown,
      ]),
    )
    .digest("hex")
}

export async function markUnknown(ctx: Ctx, task: Folder, cycle = randomUUID()): Promise<void> {
  await updateRecord(ctx, task, async () => {
    await ctx.fs.atomicWrite(unknownPath(task), `${JSON.stringify({ cycle })}\n`)
    return null
  })
}

/**
 * A task without a readable record is one shipped before landing existed, unless a record that could
 * not be read is there, or the close left word that writing it failed: then it is landing, its approved
 * head unknown. Two existence checks, no git.
 */
export async function recordUnreadable(ctx: Ctx, task: Folder): Promise<boolean> {
  return (await ctx.fs.exists(landingPath(task))) || (await ctx.fs.exists(unknownPath(task)))
}

const text = (value: unknown) => (typeof value === "string" && value !== "" ? value : null)

function approvalsOf(value: unknown): LandingRecord["approvals"] {
  if (!Array.isArray(value)) return []
  return value.flatMap((entry: unknown) => {
    const item = entry as { sha?: unknown; at?: unknown; scope?: { from?: unknown; to?: unknown } }
    return typeof item?.sha === "string" && typeof item.at === "number"
      ? [
          {
            sha: item.sha,
            at: item.at,
            ...(typeof item.scope?.from === "string" && typeof item.scope.to === "string"
              ? { scope: { from: item.scope.from, to: item.scope.to } }
              : {}),
          },
        ]
      : []
  })
}

function landedOf(value: unknown): LandingRecord["landed"] {
  const landed = value as { how?: unknown; at?: unknown } | null
  return typeof landed?.at === "number" && RECORDED_HOWS.has(landed.how as RecordedHow)
    ? { how: landed.how as RecordedHow, at: landed.at }
    : null
}

export async function readRecord(ctx: Ctx, task: Folder): Promise<LandingRecord | null> {
  try {
    const parsed = JSON.parse(await ctx.fs.readFile(landingPath(task))) as Record<string, unknown>
    if (typeof parsed.approvedHead !== "string" || parsed.approvedHead === "") return null
    const change = changeOf(parsed.change)
    return {
      ...(typeof parsed.cycle === "string" ? { cycle: parsed.cycle } : {}),
      ...(typeof (parsed.markedFrom as { from?: unknown })?.from === "string" &&
      typeof (parsed.markedFrom as { to?: unknown }).to === "string"
        ? { markedFrom: parsed.markedFrom as { from: string; to: string } }
        : {}),
      approvedHead: parsed.approvedHead,
      base: text(parsed.base),
      branch: text(parsed.branch),
      approvals: approvalsOf(parsed.approvals),
      ...(change ? { change } : {}),
      landed: landedOf(parsed.landed),
      ...(typeof parsed.checked === "string" ? { checked: parsed.checked } : {}),
      ...(Array.isArray(parsed.own)
        ? { own: parsed.own.filter((sha): sha is string => typeof sha === "string") }
        : {}),
    }
  } catch {
    return null
  }
}

/** `change` returns the record to write, or null to leave it as it is; the result is what stands. */
export async function updateRecord(
  ctx: Ctx,
  task: Folder,
  change: (fresh: LandingRecord | null) => Promise<LandingRecord | null> | LandingRecord | null,
): Promise<LandingRecord | null> {
  await ctx.fs.mkdir(task.runtimeDir)
  return ctx.fs.withLock(join(task.runtimeDir, "landing.lock"), async () => {
    const fresh = await readRecord(ctx, task)
    const next = await change(fresh)
    if (next !== null) await ctx.fs.atomicWrite(landingPath(task), `${JSON.stringify(next)}\n`)
    return next ?? fresh
  })
}

/**
 * Whether the task was built on its base branch. It has no branch of its own then: later commits on
 * the base belong to whoever made them, never to this task, so it lists no changes and lands by its
 * approved head alone.
 */
export const onBase = (record: Pick<LandingRecord, "branch" | "base">) =>
  record.branch !== null && record.branch === record.base

/** A task built on its base: its own commits after the approved one, oldest first. */
export function pendingOwn(record: Pick<LandingRecord, "own" | "approvedHead">): string[] {
  const own = record.own ?? []
  return own.slice(own.indexOf(record.approvedHead) + 1)
}

/** `commit fix` on a shipped task that has not landed: the commit is the task's own, for Review. */
export async function noteOwnCommit(ctx: Ctx, task: Folder, sha: string): Promise<void> {
  await updateRecord(ctx, task, (fresh) =>
    fresh !== null && fresh.landed === null && !(fresh.own ?? []).includes(sha)
      ? { ...fresh, own: [...(fresh.own ?? []), sha] }
      : null,
  )
}

/**
 * What approving `full` does to the record read under the lock: the record to write (null: nothing
 * to write) and why it was refused (null: it was not).
 */
export function approvalOf(
  fresh: LandingRecord | null,
  full: string,
  tip: string | null,
  now: number,
  scope?: { from: string; to: string },
): { next: LandingRecord | null; why: string | null } {
  if (fresh === null || fresh.landed !== null)
    return { next: null, why: "This change has landed. Further changes go in a follow-up task." }
  const seen = full !== tip && fresh.approvals.some((a) => a.sha === full)
  if (full === fresh.approvedHead || seen) return { next: null, why: null }
  const why = changeRefusal(fresh, full, tip)
  if (why !== null) return { next: null, why }
  return {
    next: {
      ...fresh,
      approvals: [...fresh.approvals, { sha: full, at: now, ...(scope ? { scope } : {}) }],
      approvedHead: full,
    },
    why: null,
  }
}

/** Why `full` cannot be approved as the change after the approval; null when it can. */
function changeRefusal(record: LandingRecord, full: string, tip: string | null): string | null {
  if (onBase(record) && tip === null)
    return `This task was built on ${record.base}: only its own fixes after the approval can be approved, and there are none. Other commits there are not its changes.`
  if (tip === null)
    return `The branch ${record.branch ?? "of this task"} is gone, so there is no head to approve.`
  // A rewritten branch is approved by its current head too: Review shows it as rewritten first.
  if (full !== tip)
    return `${full.slice(0, 8)} is not the current head of ${record.branch} (${tip.slice(0, 8)}). Look at the changes again.`
  return null
}
