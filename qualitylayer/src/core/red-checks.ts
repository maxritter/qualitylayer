// What a red project check is. A red check is a red gate: a reviewer's verdict never clears it, and
// the agent fixes it, also when it was red before the task. The person's review opens with one only
// when the agent recorded why it cannot be fixed (`verify keep-red "<why>"`), and shows it red with
// that reason. This module is the one place the rule is read, for the final gate, the open items and
// the facts above the page:
//
//   on_base       the same command failed in the recorded run on the task's base commit
//                 (`check all --base`) and everything that fails now failed there too: tests by
//                 name, a lint or type check's findings by file and message, anything else by the
//                 same exit and output;
//   new_failures  some tests fail now that did not fail on the base;
//   unmatched     red on the base too, but nothing shows that it is the same failure;
//   kept          left red with a reason, and not shown to be red on the base.
//
// A check absent from the map has no such standing: nothing says it was red before the task.

import type { Ctx } from "../ctx.ts"
import {
  type CheckRecord,
  checksRanSinceAsked,
  commandsFor,
  latestRuns,
  readCheckRecords,
} from "./checks.ts"
import { buildRevision } from "./gate/revision.ts"
import { buildBase } from "./git/base.ts"
import { comparedRuns, ordinaryRed } from "./red-compare.ts"
import { skippedRequiredRuns } from "./required-skips.ts"
import { readEvents, type Task } from "./task/store.ts"

export type RedStanding =
  /** `reason`: why the agent left it red. */
  | { state: "on_base"; reason?: string }
  /** `since`: whether this change broke it, or nothing recorded says so. */
  | { state: "kept"; since: "change" | "unknown"; reason: string }
  | { state: "new_failures"; names: string[]; known: number }
  | { state: "unmatched" }

const KEPT_BY_YOU = "you kept it red"

export type Excusal = {
  standing: ReadonlyMap<CheckRecord, RedStanding>
  /** Dependency files the task changed: the base run borrowed this checkout's installed ones, so it proves nothing. */
  unfair: string[]
}

/** A manifest or lockfile: what the base checkout's borrowed dependencies stand in for. */
const DEPENDENCY_FILE =
  /(?:^|\/)(?:package\.json|bun\.lockb?|package-lock\.json|yarn\.lock|pnpm-lock\.yaml|pyproject\.toml|uv\.lock|poetry\.lock|Pipfile\.lock|requirements[^/]*\.txt|Cargo\.toml|Cargo\.lock|go\.mod|go\.sum)$/

/** The dependency files the task changed against the base. */
async function changedDependencies(ctx: Ctx, task: Task, base: string): Promise<string[]> {
  const changed = await ctx.git.run(task.repoRoot, ["diff", "--name-only", base, "--"])
  const added = await ctx.git.run(task.repoRoot, ["ls-files", "--others", "--exclude-standard"])
  if (changed.code !== 0 || added.code !== 0)
    return ["(the changes against the base could not be listed)"]
  return [...new Set(`${changed.stdout}\n${added.stdout}`.split("\n"))].filter((file) =>
    DEPENDENCY_FILE.test(file.trim()),
  )
}

const greenRun = (run: CheckRecord | undefined): boolean =>
  run?.ran === true && run.exit === 0 && run.notRun === undefined

/** Why each check was left red, by command: what `verify keep-red` recorded last. */
type LeftRed = ReadonlyMap<string, Record<string, unknown>>

async function leftRed(ctx: Ctx, task: Task): Promise<LeftRed> {
  const events = (await readEvents(ctx, task)).filter((e) => e.event === "check_kept_red")
  return new Map(events.flatMap((e) => (e.commands as string[]).map((command) => [command, e])))
}

/**
 * The reason a red result is left red, while it covers it: given for this revision, or for a run in
 * which everything that fails now failed too. A new failure needs a fix or a reason of its own.
 */
async function reasonFor(
  ctx: Ctx,
  task: Task,
  result: CheckRecord,
  known: { left: LeftRed; records: readonly CheckRecord[]; revision: string },
): Promise<string | undefined> {
  const left = known.left.get(result.command)
  if (left === undefined) return undefined
  const covered = known.records.find(
    (run) => run.scope === "all" && run.command === result.command && run.at === left.run,
  )
  const holds =
    left.run === result.at ||
    left.revision === known.revision ||
    (ordinaryRed(result) &&
      ordinaryRed(covered) &&
      (await comparedRuns(ctx, task, result, covered)).state === "on_base")
  if (!holds) return undefined
  // Until version 17: in 16.0.1 and earlier the person chose this, and no reason was recorded.
  return typeof left.reason === "string" ? left.reason : KEPT_BY_YOU
}

async function standingForCheck(
  ctx: Ctx,
  task: Task,
  result: CheckRecord,
  ran: CheckRecord | undefined,
  { unfair, reason }: { unfair: boolean; reason: string | undefined },
): Promise<RedStanding | undefined> {
  const comparable = ordinaryRed(result) && ordinaryRed(ran)
  const found = !comparable
    ? undefined
    : unfair
      ? ({ state: "unmatched" } as const)
      : await comparedRuns(ctx, task, result, ran)
  if (reason === undefined) return found
  if (found?.state === "on_base") return { ...found, reason }
  const broken = found?.state === "new_failures" || (!unfair && greenRun(ran))
  return { state: "kept", since: broken ? "change" : "unknown", reason }
}

/**
 * The standing of each red project result of the current revision that has one. A run that did not
 * end the ordinary way is never compared, and neither is any run when the task changed a dependency
 * file (`unfair`). With the revision unreadable nothing can be said of any.
 */
export async function excusedChecks(
  ctx: Ctx,
  task: Task,
  records: readonly CheckRecord[],
  revision: string | null,
  asRecorded = false,
): Promise<Excusal> {
  const standing = new Map<CheckRecord, RedStanding>()
  const current = latestRuns(records.filter((r) => r.scope === "all"))
  if (current.length === 0 || revision === null) return { standing, unfair: [] }
  const baseRuns = records.filter((r) => r.scope === "base")
  const base = baseRuns.length > 0 ? await buildBase(ctx, task).catch(() => null) : null
  const baseOf = new Map(
    latestRuns(baseRuns.filter((r) => r.revision === base)).map((r) => [r.command, r]),
  )
  const unfair = base !== null && baseOf.size > 0 ? await changedDependencies(ctx, task, base) : []
  const left = await leftRed(ctx, task)
  for (const result of current) {
    // A run that stands as recorded counts like one on this revision.
    if (greenRun(result) || (!asRecorded && result.revision !== revision)) continue
    const found = await standingForCheck(ctx, task, result, baseOf.get(result.command), {
      unfair: unfair.length > 0,
      reason: await reasonFor(ctx, task, result, { left, records, revision }),
    })
    if (found !== undefined) standing.set(result, found)
  }
  return { standing, unfair }
}

/** The new failures in a red result's standing, or none. */
export const newFailures = (excusal: Excusal, record: CheckRecord): string[] => {
  const standing = excusal.standing.get(record)
  return standing?.state === "new_failures" ? standing.names : []
}

/**
 * The approved project checks whose latest result on the current inputs is red (a failure, a
 * timeout, an interruption): not one shown to be red on the base too, one left red with a reason, or
 * a required line skipped with one. They keep the task from Review whatever the reviewer ruled.
 * `excused` is what the same read found about the red results: one rule for the final gate and for
 * the open items.
 */
function isUnexcusedRed(
  last: CheckRecord | undefined,
  skipped: readonly string[],
  command: string,
  currentRevision: { asRecorded: boolean; revision: string | null },
  excused: Excusal,
): last is CheckRecord {
  if (!last?.ran || (last.exit === 0 && !last.timedOut)) return false
  if (skipped.includes(command)) return false
  const matchesRevision =
    currentRevision.asRecorded ||
    currentRevision.revision === null ||
    last.revision === currentRevision.revision
  const state = excused.standing.get(last)?.state
  return matchesRevision && state !== "on_base" && state !== "kept"
}

export async function projectRedState(
  ctx: Ctx,
  task: Task,
  known?: readonly CheckRecord[],
  recorded?: boolean,
): Promise<{ red: CheckRecord[]; excused: Excusal }> {
  const records = known ?? (await readCheckRecords(ctx, task))
  const revision = await buildRevision(ctx, task).catch(() => null)
  const found = await commandsFor(ctx, task, { kind: "all" })
  if (!found.ok)
    return { red: [], excused: await excusedChecks(ctx, task, records, revision, recorded) }
  const runs = records.filter((r) => r.scope === "all")
  // A red run whose inputs moved since still counts when the agent ran the checks after it was
  // asked and only another session's files moved: the gate and the open items read it the same way.
  const stale = found.data.now.some((command) => {
    const last = runs.filter((r) => r.command === command).at(-1)
    return last?.ran && (last.exit !== 0 || last.timedOut) && last.revision !== revision
  })
  const asRecorded =
    recorded ?? (stale && revision !== null && (await checksRanSinceAsked(ctx, task)))
  const excused = await excusedChecks(ctx, task, records, revision, asRecorded)
  const skipped = await skippedRequiredRuns(ctx, task)
  const red: CheckRecord[] = []
  for (const command of found.data.now) {
    const last = runs.filter((r) => r.command === command).at(-1)
    if (isUnexcusedRed(last, skipped, command, { asRecorded, revision }, excused)) red.push(last)
  }
  return { red, excused }
}
