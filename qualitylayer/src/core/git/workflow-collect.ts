// The parts a workflow's change is read from (workflow-changes.ts): the edits its sessions saved, what a
// commit covers of them, and the patches of the ones shown.

import type { Ctx } from "../../ctx.ts"
import { lineTotal } from "../review/line-counts.ts"
import type { ChangeHistory, WalkFile } from "../review/walkthrough.ts"
import type { Task } from "../task/store.ts"
import type { nativeCoverage } from "./workflow-coverage.ts"
import { liveBeside } from "./workflow-live.ts"
import { readNetPart } from "./workflow-net-patch.ts"
import type { committedParts, OwnedPart } from "./workflow-parts.ts"
import { localPart, WORKFLOW_BYTE_BUDGET } from "./workflow-saved.ts"
import { addUnattributed } from "./workflow-unattributed.ts"
import { untracedFiles } from "./workflow-untraced.ts"
import { WORKING_CLOSED_KEEP_MS } from "./working-limits.ts"
import { forgetWorkingPatches } from "./working-patch-cache.ts"
import { expireWorkingRecords, readWorkingLedger, workingTaskKey } from "./working-records.ts"

/** What a read has gathered so far: `parts` by their stamp, `pending` by the path or commit it names. */
type Gathered = { parts: Map<string, OwnedPart>; pending: Map<string, string> }

export function recordCommitWarnings(
  committed: Awaited<ReturnType<typeof committedParts>>,
  pending: Map<string, string>,
) {
  for (const sha of committed.historical ? [] : (committed.staleCommits ?? []))
    pending.set(
      `Commit ${sha.slice(0, 12)}`,
      "Historical receipt no longer on this branch; only current registered commits are shown. Re-register exclusive slice replacements; retain shared receipts and use qualitylayer verify judge for a proven rewrite's fresh full-working-tree review. Earlier verification is retained.",
    )
  for (const sha of committed.unavailableCommits ?? [])
    pending.set(`Commit ${sha.slice(0, 12)}`, "This registered patch is unavailable.")
}

export async function collectWorkingParts(
  ctx: Ctx,
  task: Task,
  state: Gathered & { history?: ChangeHistory },
  /** Whether the read returns whole patches, not the inventory or a page of one file. */
  patches: boolean,
) {
  if (state.history) return { working: [] as OwnedPart[], live: [] as OwnedPart[], recordCount: 0 }
  if (patches) await expireWorkingRecords(ctx)
  const records = (await readWorkingLedger(ctx)).records
    .filter((row) => row.task === workingTaskKey(task))
    .sort((a, b) => a.at - b.at)
  const working: OwnedPart[] = []
  for (const record of records) {
    const expired =
      record.closed !== undefined && ctx.clock.now() - record.closed >= WORKING_CLOSED_KEEP_MS
    const effective = expired ? { ...record, state: "unavailable" as const } : record
    for (const op of record.operations) {
      const part = localPart(task, effective, op, state.pending)
      if (!part) continue
      working.push(part)
      if (!part.unavailable) state.parts.set(part.view.stamp, part)
    }
  }
  forgetWorkingPatches(
    task,
    new Set(working.filter((part) => !part.unavailable).map((part) => part.view.stamp)),
  )
  const live = await liveBeside(ctx, task, working, state, { patches })
  await addUnattributed(ctx, task, state.parts, state.pending)
  return { working, live, recordCount: records.length }
}

export function applyCoverageRelation(
  relation: Awaited<ReturnType<typeof nativeCoverage>>,
  working: OwnedPart[],
  parts: Map<string, OwnedPart>,
  pending: Map<string, string>,
) {
  for (const stamp of relation.withheld) {
    const part = parts.get(stamp)
    if (part)
      pending.set(
        part.view.path,
        "Some commit changes could not be attributed from the saved edits.",
      )
    parts.delete(stamp)
  }
  for (const part of working) {
    const commit = relation.associated.get(part.view.stamp)
    if (commit && !part.unavailable) {
      part.view.kind = "commit"
      part.view.label = commit.slice(0, 8)
    }
  }
}

/** The traced files, then the checkout's changed files no record ties to a task. */
export async function withUntraced(
  ctx: Ctx,
  task: Task,
  traced: WalkFile[],
  state: Gathered,
  patches: boolean,
): Promise<WalkFile[]> {
  const untraced = await untracedFiles(ctx, task, traced, state.pending, { patches })
  for (const part of untraced.parts) state.parts.set(part.view.stamp, part)
  return [...traced, ...untraced.files]
}

/** The joined parts with their patches and counts, for a read that returns whole patches. */
export async function materializeNet(
  ctx: Ctx,
  task: Task,
  files: WalkFile[],
  parts: Map<string, OwnedPart>,
  pending: Map<string, string>,
) {
  const budget = { left: WORKFLOW_BYTE_BUDGET }
  for (const file of files) {
    for (const [index, view] of (file.parts ?? []).entries()) {
      const part = parts.get(view.stamp)
      if (!part?.net || !file.parts) continue
      try {
        const read = await readNetPart(ctx, task, part, budget)
        parts.set(view.stamp, read)
        file.parts[index] = read.view
      } catch {
        pending.set(file.path, "Saved source is unavailable or exceeds the reading limit.")
      }
    }
    if (!file.parts?.some((view) => parts.get(view.stamp)?.net)) continue
    file.additions = lineTotal(file.parts, "additions")
    file.deletions = lineTotal(file.parts, "deletions")
  }
}
