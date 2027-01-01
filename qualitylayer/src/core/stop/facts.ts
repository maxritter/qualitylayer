// What the records say at a stop, in one line the person can rely on: how many results are proven,
// whether the checks passed, and what was due and did not run. Computed once on the server, from
// QualityLayer's own records only; the page never supplies any of it.

import type { Ctx } from "../../ctx.ts"
import type { ResolvedFactoryRun } from "../../factory-contracts.ts"
import { type CheckRecord, latestRuns, readCheckRecords } from "../checks.ts"
import { readCodeHealth } from "../code-health-record.ts"
import { byCode } from "../code-order.ts"
import { didNotRun, shortReason } from "../code-quality/scanners/not-run.ts"
import { readTaskScans } from "../code-quality/scanners/task-scans.ts"
import { changedSinceRead } from "../done/last-read.ts"
import { hintsWords, leftNow, leftOpen, SEAT_NAMES } from "../done/left-open.ts"
import { aboutSecurity } from "../done/reviews.ts"
import { readPointRuns } from "../done/runs.ts"
import { type Smaller, smallerFindings } from "../done/smaller.ts"
import { healthOnlyShown } from "../factory-runtime/settled.ts"
import { secondFiles } from "../git/second-code.ts"
import { buildOwnPaths, secretsCommitted } from "../git/task-change.ts"
import type { PassJudgedOn } from "../proof-words.ts"
import { readRun, reasonOf } from "../review/cross.ts"
import type { ReviewOnlyRecord } from "../review/review-only.ts"
import { otherVendorInstalled } from "../review/vendors.ts"
import { changedSinceReview } from "../ship/changed-since-review.ts"
import { type ClosingPass, passOf, readClosedPass } from "../ship/closing-pass.ts"
import type { Task } from "../task/store.ts"
import { readVerifyMode } from "../task/verify-mode.ts"
import { taskFlow } from "../task-flow.ts"
import { countProven } from "./count.ts"
import { factoryChecks, nameOf, none, projectChecks, ranUnplanned } from "./facts-checks.ts"
import { factsWords } from "./facts-words.ts"
import { LEFT_OPEN } from "./point-words.ts"
import { hintWords } from "./smaller-words.ts"
import { hasResults, type Stop } from "./stops.ts"
import type { ProofRow, StopFacts } from "./types.ts"

type NotRun = StopFacts["notRun"]
/** Verify's own work that was due and did not run: scans, code health, second opinion. */
async function verifyNotRun(ctx: Ctx, task: Task): Promise<NotRun> {
  const [scans, health, flowed, second] = await Promise.all([
    readTaskScans(ctx, task),
    readCodeHealth(ctx, task),
    taskFlow(ctx, task),
    readRun(ctx, task, "verify"),
  ])
  const noVendor =
    flowed.changeSecondOpinion && second === null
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

/** Whether nothing was changed, here and in the Plan's other repositories. */
async function holdsNothing(ctx: Ctx, task: Task): Promise<boolean> {
  if ((await buildOwnPaths(ctx, task))?.length !== 0) return false
  return (await secondFiles(ctx, task)).every(({ files }) => files.length === 0)
}

const smallerWords = ({ seat, text }: Smaller) => ({
  what: `${SEAT_NAMES[seat]}: ${text}`,
  ...(aboutSecurity(seat, text) ? { security: true as const } : {}),
})

/** The code health hints of a factory that only shows them; one left with a reason stands with that. */
async function shownHints(
  ctx: Ctx,
  task: Task,
  run: ResolvedFactoryRun | null,
): Promise<{ what: string }[]> {
  if (!healthOnlyShown(run)) return []
  const left = await leftNow(ctx, task)
  const hints = ((await readCodeHealth(ctx, task))?.introduced ?? []).filter(
    ({ id }) => !left.has(`finding:${id}`),
  )
  const [first] = hints
  if (first === undefined) return []
  return hints.length === 1
    ? [{ what: `Code health: ${hintWords(first.message, first.path)}` }]
    : [{ what: hintsWords(hints.map(({ path }) => path)) }]
}

/** The points the agent left without proof; the row says why, and the line does too. */
const leftPoints = (proof: readonly ProofRow[]): NonNullable<StopFacts["left"]> =>
  proof.flatMap(({ point, title, otherwise }) =>
    otherwise?.startsWith(`${LEFT_OPEN}: `)
      ? [
          {
            what: `Done means ${point}, ${title.replace(/\.$/, "")}`,
            why: otherwise.slice(LEFT_OPEN.length + 2),
          },
        ]
      : [],
  )

/** What the project's checks and the points' own commands ran with although it is not in the change. */
async function ranBeside(ctx: Ctx, task: Task, records: readonly CheckRecord[]): Promise<string[]> {
  const checks = latestRuns(records.filter((record) => record.scope === "all"))
  const points = new Map((await readPointRuns(ctx, task)).map((run) => [run.point, run]))
  return [...new Set([...checks, ...points.values()].flatMap(({ beside = [] }) => beside))].sort(
    byCode,
  )
}

/** The files behind a pass that no longer stands, while the review of it is still open. */
async function changedAt(
  ctx: Ctx,
  task: Task,
  judged: PassJudgedOn | null,
): Promise<Pick<StopFacts, "changed">> {
  if (!judged?.code || task.stage !== "verify") return {}
  const changed = await changedSinceReview(ctx, task)
  return changed.length > 0 ? { changed } : {}
}

/** Whether the change is empty, and what nobody read again after it changed: known once it is in Verify. */
async function inVerify(ctx: Ctx, task: Task): Promise<Pick<StopFacts, "empty" | "unread">> {
  const empty = await holdsNothing(ctx, task)
  const unread = await changedSinceRead(ctx, task)
  return { ...(empty ? { empty } : {}), ...(unread.length > 0 ? { unread } : {}) }
}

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
  const verified = hasResults(task, stop)
  const records = verified ? await readCheckRecords(ctx, task) : []
  const project = await projectChecks(ctx, task, records)
  const factory = run === null ? none() : factoryChecks(run, stop, records.length > 0)
  const passed = project.passed + factory.passed
  const failed = project.failed + factory.failed
  const recorded = [...project.notRun, ...factory.notRun]
  const judged = verified ? await movedSincePass(ctx, task, at.closing) : null
  const left = verified ? [...(await leftOpen(ctx, task)), ...leftPoints(proof)] : []
  const smaller = verified
    ? [
        ...(await smallerFindings(ctx, task)).map(smallerWords),
        ...(await shownHints(ctx, task, run)),
      ]
    : []
  const beside = verified ? await ranBeside(ctx, task, records) : []
  const secrets = verified ? await secretsCommitted(ctx, task) : []
  const changed = await changedAt(ctx, task, judged)
  const facts = {
    // Nobody has ruled on any result yet: "0 of 3" would read as a failure.
    points: proof.some(({ state }) => state !== "checking") ? countProven(proof) : null,
    checks: passed + failed > 0 ? { passed, failed } : null,
    ...ranUnplanned(run, records),
    notRun: [...recorded, ...(verified ? unsaid(await verifyNotRun(ctx, task), recorded) : [])],
    red: [...project.red, ...factory.red],
    ...(left.length > 0 ? { left } : {}),
    ...(smaller.length > 0 ? { smaller } : {}),
    ...(task.stage === "verify" && verified ? await inVerify(ctx, task) : {}),
    ...(beside.length > 0 ? { beside } : {}),
    ...(secrets.length > 0 ? { secrets } : {}),
    moved: judged !== null,
    ...changed,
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
