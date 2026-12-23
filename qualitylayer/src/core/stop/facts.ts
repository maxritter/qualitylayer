// What the records say at a stop, in one line the person can rely on: how many results are proven,
// whether the checks passed, and what was due and did not run. Computed once on the server, from
// QualityLayer's own records only; the page never supplies any of it.

import type { Ctx } from "../../ctx.ts"
import type { ResolvedFactoryRun } from "../../factory-contracts.ts"
import { type CheckRecord, latestRuns, readCheckRecords } from "../checks.ts"
import { readCodeHealth } from "../code-health-record.ts"
import { didNotRun, shortReason } from "../code-quality/scanners/not-run.ts"
import { readTaskScans } from "../code-quality/scanners/task-scans.ts"
import { BLOCK_NAMES, blockId } from "../factory/block-names.ts"
import { recordedChecks } from "../factory-runtime/recorded-checks.ts"
import { buildRevision } from "../gate/revision.ts"
import { passRoles, qualityRowsFor } from "../polish.ts"
import type { PassJudgedOn } from "../proof-words.ts"
import { excusedChecks } from "../red-checks.ts"
import { readRun, reasonOf } from "../review/cross.ts"
import type { ReviewOnlyRecord } from "../review/review-only.ts"
import { otherVendorInstalled } from "../review/vendors.ts"
import { type ClosingPass, passOf, readClosedPass } from "../ship/closing-pass.ts"
import type { Task } from "../task/store.ts"
import { readVerifyMode } from "../task/verify-mode.ts"
import { taskFlow } from "../task-flow.ts"
import { countProven } from "./count.ts"
import { factsWords, KEPT_RED, RED_ON_BASE } from "./facts-words.ts"
import type { Stop } from "./stops.ts"
import type { ProofRow, StopFacts } from "./types.ts"

export { factsWords } from "./facts-words.ts"

type NotRun = StopFacts["notRun"]
type Checked = Pick<StopFacts, "notRun" | "red"> & { passed: number; failed: number }

const none = (): Checked => ({ passed: 0, failed: 0, notRun: [], red: [] })

const nameOf = (ref: string): string => {
  const id = blockId(ref)
  const words = id.replace(/[-_]+/g, " ")
  return BLOCK_NAMES[id] ?? `${words.charAt(0).toUpperCase()}${words.slice(1)}`
}

/** The latest `check all`: each command passed, failed, did not run, or is red for another reason. */
async function projectChecks(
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
    if (missed(record))
      found.notRun.push({ name, ...(record.notRun ? { why: record.notRun } : {}) })
    else if (green(record)) found.passed++
    else if (standing.get(record)?.state === "on_base") found.red.push({ name, why: RED_ON_BASE })
    else if (standing.get(record)?.state === "kept") found.red.push({ name, why: KEPT_RED })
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

/** Verify's own work that was due and did not run: scans, code health, security areas, second opinion. */
async function verifyNotRun(ctx: Ctx, task: Task): Promise<NotRun> {
  const [scans, health, flowed, second] = await Promise.all([
    readTaskScans(ctx, task),
    readCodeHealth(ctx, task),
    taskFlow(ctx, task),
    readRun(ctx, task, "verify"),
  ])
  const quality = await qualityRowsFor(ctx, task, passRoles(flowed.flow), [])
  const areas = quality.flatMap((row) => row.coverage ?? [])
  const noVendor =
    flowed.flow.changeSecondOpinion && second === null
      ? (await otherVendorInstalled(ctx, task)) === false
      : false
  const stopped = second?.state === "failed" || second?.state === "timed_out"
  return [
    ...(scans?.results ?? []).filter(didNotRun).map((scan) => ({
      name: nameOf(scan.scanner),
      why: shortReason(scan.notChecked[0]?.reason ?? "unknown"),
    })),
    ...(health?.state === "not_checked"
      ? [{ name: nameOf("qlty"), why: shortReason(health.reason ?? "unknown") }]
      : []),
    ...areas.map((area) => ({ name: `Security review of ${area.scope}` })),
    ...(second !== null && stopped ? [{ name: "Second opinion", why: reasonOf(second) }] : []),
    ...(noVendor ? [{ name: "Second opinion", why: "no other coding agent is installed" }] : []),
  ]
}

/** What the pass the proof comes from was given on, where the code or the Plan moved since; else null. */
async function movedSincePass(
  ctx: Ctx,
  task: Task,
  closing: ClosingPass | undefined,
): Promise<PassJudgedOn | null> {
  if (closing === undefined && task.stage === "shipped") {
    const closed = await readClosedPass(ctx, task)
    return closed?.stands === false ? { commit: closed.commit, code: closed.code ?? true } : null
  }
  if (closing === undefined && (await readVerifyMode(ctx, task)) !== "rechecking") return null
  const pass = closing ?? (await passOf(ctx, task))
  return pass.stands ? null : pass
}

/** Verify's own work by name, without what the factory's checks already said did not run. */
const unsaid = (missed: NotRun, said: NotRun): NotRun =>
  [...new Map(missed.map((m) => [m.name, m])).values()].filter(
    ({ name }) => !said.some((each) => each.name === name),
  )

/** The facts of a stop; null while the records say nothing about it. */
export async function stopFacts(
  ctx: Ctx,
  task: Task,
  at: {
    stop: Stop
    run: ResolvedFactoryRun | null
    proof: readonly ProofRow[]
    /** The pass as the approval being recorded reads it, before its record is there to read. */
    closing?: ClosingPass | undefined
  },
): Promise<StopFacts | null> {
  const { stop, run, proof } = at
  // A stop before the build promises; only the factory's own checks can have said anything yet.
  const verified = stop.built && (task.stage === "verify" || task.stage === "shipped")
  const records = verified ? await readCheckRecords(ctx, task) : []
  const project = await projectChecks(ctx, task, records)
  const factory = run === null ? none() : factoryChecks(run, stop, records.length > 0)
  const passed = project.passed + factory.passed
  const failed = project.failed + factory.failed
  const recorded = [...project.notRun, ...factory.notRun]
  const judged = verified ? await movedSincePass(ctx, task, at.closing) : null
  const facts = {
    points: verified && proof.length > 0 ? countProven(proof) : null,
    checks: passed + failed > 0 ? { passed, failed } : null,
    notRun: [...recorded, ...(verified ? unsaid(await verifyNotRun(ctx, task), recorded) : [])],
    red: [...project.red, ...factory.red],
    moved: judged !== null,
  }
  const words = factsWords(facts, "proven", judged ?? undefined)
  return words === "" ? null : { ...facts, words }
}

/** The same line for a review of a change somebody already made; its points hold or fail. */
export function reviewFacts(record: ReviewOnlyRecord): StopFacts {
  const holds = record.points.filter((point) => point.state === "holds")
  const facts = {
    points:
      record.points.length === 0
        ? null
        : {
            proven: holds.length,
            total: record.points.length,
            failed: record.points.length - holds.length,
            yours: 0,
          },
    checks:
      record.checks.length === 0
        ? null
        : {
            passed: record.checks.filter((check) => check.result === "passed").length,
            failed: record.checks.filter((check) => check.result === "failed").length,
          },
    notRun: [
      ...holds
        .filter((point) => point.how === "read")
        .map((point) => ({ name: point.text, why: "Read, not run" })),
      ...(record.independent ? [] : [{ name: "Fresh reviewer", why: "none was available" }]),
    ],
    red: [],
    moved: false,
  }
  return { ...facts, words: factsWords(facts, "hold") }
}
