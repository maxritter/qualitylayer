// What the recorded checks say at a stop: the task's own commands, and the factory's checks and reviews.

import type { Ctx } from "../../ctx.ts"
import type { ResolvedFactoryRun } from "../../factory-contracts.ts"
import { type CheckRecord, latestRuns } from "../checks.ts"
import { BLOCK_NAMES, blockId } from "../factory/block-names.ts"
import { recordedChecks } from "../factory-runtime/recorded-checks.ts"
import { buildRevision } from "../gate/revision.ts"
import { excusedChecks } from "../red-checks.ts"
import type { Task } from "../task/store.ts"
import { KEPT_RED, RED_ON_BASE } from "./facts-words.ts"
import type { Stop } from "./stops.ts"
import type { StopFacts } from "./types.ts"

export type Checked = Pick<StopFacts, "notRun" | "red"> & { passed: number; failed: number }

export const none = (): Checked => ({ passed: 0, failed: 0, notRun: [], red: [] })

export const nameOf = (ref: string): string => {
  const id = blockId(ref)
  const words = id.replace(/[-_]+/g, " ")
  return BLOCK_NAMES[id] ?? `${words.charAt(0).toUpperCase()}${words.slice(1)}`
}

/** The latest `check all`: each command passed, failed, did not run, or is red for another reason. */
export async function projectChecks(
  ctx: Ctx,
  task: Task,
  records: readonly CheckRecord[],
): Promise<Checked> {
  const found = none()
  const latest = latestRuns(records.filter((record) => record.scope === "all"))
  const green = (record: CheckRecord) => record.ran && record.exit === 0
  const missed = (record: CheckRecord) => !record.ran || record.notRun !== undefined
  const open = latest.some((record) => !missed(record) && !green(record))
  const revision = open ? await buildRevision(ctx, task).catch(() => null) : null
  const standing = open ? (await excusedChecks(ctx, task, records, revision)).standing : new Map()
  for (const record of latest) {
    const name = record.command
    const kept = standing.get(record)?.state
    if (missed(record))
      found.notRun.push({ name, ...(record.notRun ? { why: record.notRun } : {}) })
    else if (green(record)) found.passed++
    else if (kept === "on_base") found.red.push({ name, why: RED_ON_BASE })
    else if (kept === "kept") found.red.push({ name, why: KEPT_RED })
    else found.failed++
  }
  return found
}

/** What the factory's own checks and reviews recorded up to this stop, the newest round of each stage. */
export function factoryChecks(
  run: ResolvedFactoryRun,
  stop: Pick<Stop, "id">,
  hasProjectChecks: boolean,
): Checked {
  const found = none()
  const order = run.pinnedSpec.blueprint.stageOrder
  const reached = order.slice(0, order.indexOf(stop.id) + 1)
  const latest = new Map(
    recordedChecks(run)
      .filter(({ stageId }) => reached.includes(stageId))
      .map((recorded) => [recorded.check, recorded]),
  )
  for (const { record, label } of latest.values()) {
    const id = record.component?.startsWith("ql/") ? record.component : record.stepId
    // The commands behind it are counted one by one where the task recorded them itself.
    if (hasProjectChecks && blockId(id) === "project-checks") continue
    const review = record.point === "review"
    if (record.outcome === "unavailable" || record.outcome === "unverified")
      found.notRun.push({
        name: label ?? nameOf(id),
        ...(record.reason ? { why: record.reason } : {}),
      })
    // A review with findings is what the page is about, not a check that failed.
    else if (review || record.outcome === "not-needed") continue
    else if (record.outcome === "passed") found.passed++
    else found.failed++
  }
  return found
}
