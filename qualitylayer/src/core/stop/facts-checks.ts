// What the recorded checks say at a stop: the task's own commands, and the factory's checks and reviews.

import type { Ctx } from "../../ctx.ts"
import type { ComponentCheckRecord, ResolvedFactoryRun } from "../../factory-contracts.ts"
import { type CheckRecord, latestRuns } from "../checks.ts"
import { BLOCK_NAMES, blockId } from "../factory/block-names.ts"
import { recordedChecks } from "../factory-runtime/recorded-checks.ts"
import { healthOnlyShown } from "../factory-runtime/settled.ts"
import { changedChecks } from "../gate/baseline.ts"
import { buildRevision } from "../gate/revision.ts"
import { excusedChecks, type RedStanding } from "../red-checks.ts"
import type { Task } from "../task/store.ts"
import { checkChanged, redWhy } from "./facts-words.ts"
import { missedWhy } from "./missed-words.ts"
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
  const open = latest.some((record) => !green(record))
  const revision = open ? await buildRevision(ctx, task).catch(() => null) : null
  const standing: ReadonlyMap<CheckRecord, RedStanding> = open
    ? (await excusedChecks(ctx, task, records, revision)).standing
    : new Map()
  for (const record of latest) {
    const name = record.command
    const red = standing.get(record)
    if (missed(record)) {
      const why = [record.notRun, red?.state === "kept" ? red.reason : null].filter(Boolean)
      found.notRun.push({ name, ...(why.length > 0 ? { why: why.join(". ") } : {}) })
    } else if (green(record)) found.passed++
    else if (red?.state === "on_base" || red?.state === "kept")
      found.red.push({ name, why: redWhy(red) })
    else found.failed++
  }
  if (latest.length > 0) found.notRun.push(...(await changedChecks(ctx, task)).map(checkChanged))
  return found
}

/** The commands that checked a change built past the Plan: the person reads of them here first. */
export function ranUnplanned(
  run: ResolvedFactoryRun | null,
  records: readonly CheckRecord[],
): Pick<StopFacts, "ran"> {
  if (run?.attempts.some(({ surface }) => surface === "plan") ?? true) return {}
  const all = latestRuns(records.filter((record) => record.scope === "all"))
  const ran = all.filter((record) => record.ran).map(({ command }) => `\`${command}\``)
  return ran.length > 0 ? { ran: `The project's checks that ran: ${ran.join(", ")}` } : {}
}

/** Code health hints nothing waits for are no failed check: the smaller findings name them (facts.ts). */
const onlyHints = (
  run: ResolvedFactoryRun,
  { outcome, component }: Pick<ComponentCheckRecord, "outcome" | "component">,
): boolean => outcome === "failed" && component === "ql/check/qlty" && healthOnlyShown(run)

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
  const counted = [...latest.values()].filter(({ record }) => !onlyHints(run, record))
  for (const { record, label } of counted) {
    const id = record.component?.startsWith("ql/") ? record.component : record.stepId
    // The commands behind it are counted one by one where the task recorded them itself.
    if (hasProjectChecks && blockId(id) === "project-checks") continue
    const review = record.point === "review"
    if (record.outcome === "unavailable" || record.outcome === "unverified")
      found.notRun.push({
        name: label ?? nameOf(id),
        ...(record.reason ? { why: missedWhy(record) } : {}),
      })
    // A review with findings is what the page is about, not a check that failed.
    else if (review || record.outcome === "not-needed") continue
    else if (record.outcome === "passed") found.passed++
    else found.failed++
  }
  return found
}

/** The factory's own checks and reviews that passed in their newest round; the project's commands go by their names. */
export function passedOwn(run: ResolvedFactoryRun): { name: string; insteadOf?: string }[] {
  const latest = new Map(recordedChecks(run).map((recorded) => [recorded.check, recorded]))
  return [...latest.values()].flatMap(({ record, label }) => {
    const id = record.component?.startsWith("ql/") ? record.component : record.stepId
    const passed = record.outcome === "passed" && blockId(id) !== "project-checks"
    const { insteadOf } = record
    return passed ? [{ name: label ?? nameOf(id), ...(insteadOf ? { insteadOf } : {}) }] : []
  })
}
