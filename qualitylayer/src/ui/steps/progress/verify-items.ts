// Verify as rows: the checks and reviewers it runs, and the fix round once there was one. Under a
// factory with checks of its own, those stand in place of Verify's one row for them. Nothing here
// invents progress: a row works only while a helper, a running check or the session's report says so.

import { setupHint } from "../../../core/code-quality/scanners/not-run.ts"
import { BLOCK_NAMES } from "../../../core/factory/block-names.ts"
import type { VerifyLaneId } from "../../../core/flow.ts"
import { type LaneRow, type LaneState, withoutStateWord } from "../../../core/pages/lanes.ts"
import type { ProofRow, StopFacts } from "../../../core/stop/types.ts"
import { fixRoundsOf } from "../../../core/task/stages.ts"
import type { FactoryReviewDef } from "../../../factory-contracts.ts"
import type { TaskDetail } from "../../api.ts"
import { fixingVerify, personVerify } from "../../model.ts"
import { verifyModeOf } from "../../model-core.ts"
import {
  checkReceiptOf,
  excusedChecks,
  executingCheck,
  failedChecks,
  projectCheckWords,
} from "../verify/checks.ts"
import {
  filledDetail,
  type StageItem,
  type StageItemDetail,
  type StageItemPart,
  type StageItemState,
} from "./items.ts"
import type { FactoryPlace } from "./place.ts"
import { reviewItems } from "./record-items.ts"
import { checkItems, runningFiles } from "./suite-items.ts"
import { applyProjectReceipt, collectVerifyActivity } from "./verify-activity.ts"
import { resolveVerifyPhase, type VerifyPhase } from "./verify-phase.ts"

const TITLE: Record<VerifyLaneId, string> = {
  checks: "Project checks",
  scans: "Security scans",
  security: "Security review",
  judge: "Independent review",
  second: "Second opinion",
  fix: "Fix round",
}

const LANE: Record<LaneState, StageItemState> = {
  waiting: "waiting",
  running: "working",
  done: "done",
  fail: "failed",
  you: "waiting",
  skipped: "not-needed",
}

const POINT: Record<ProofRow["state"], StageItemState> = {
  checking: "working",
  proven: "done",
  confirmed: "done",
  failed: "failed",
  "not-run": "not-run",
  yours: "waiting",
}

const pointsOf = (proof: readonly ProofRow[]): StageItemPart[] =>
  proof.map((row) => ({ key: `point-${row.point}`, title: row.title, state: POINT[row.state] }))

export type VerifyRun = {
  phase: VerifyPhase
  /** The round the agents are in or heading for; while a question holds the next one, the last that ran. */
  round: number
  lanes: LaneRow[]
  activity: ReturnType<typeof collectVerifyActivity>
}

/** What Verify's records say is going on, before it is drawn. */
export function verifyRun(task: TaskDetail): VerifyRun {
  const active = task.stage === "verify" && !personVerify(task)
  const fixing = fixingVerify(task)
  const { judgeRuns } = fixRoundsOf(task.events)
  const entered = task.events
    .filter((event) => event.to === "verify" && typeof event.ts === "number")
    .map((event) => Number(event.ts))
  // Verify has ended: no lane is still at work, whatever a record last said of it.
  const lanes = (task.verifyLanes ?? []).map((lane) =>
    !active && lane.state === "running" ? { ...lane, state: "done" as const } : { ...lane },
  )
  const rows = task.verifyActivity?.projectChecks?.commands
  if (active)
    applyProjectReceipt(
      lanes,
      rows,
      rows && failedChecks(rows) > 0 ? projectCheckWords(rows) : null,
      excusedChecks(task),
    )
  const activity = collectVerifyActivity(
    task,
    lanes,
    active,
    entered.length > 0 ? Math.max(...entered) : null,
    fixing,
  )
  const phase = resolveVerifyPhase(task, lanes, active, fixing, judgeRuns)
  const results = task.events.filter((event) => event.event === "verify_result").length
  // The next round starts with the person's answer, if they ask for one.
  const held = phase === "decision" || verifyModeOf(task) === "asked"
  const round = phase === "verified" ? results : held ? judgeRuns : judgeRuns + 1
  return { phase, round, lanes, activity }
}

function laneState(lane: LaneRow, stillRed: boolean): StageItemState {
  if (lane.state === "done" && stillRed) return "failed"
  return lane.state === "done" && lane.notRun ? "not-run" : LANE[lane.state]
}

function laneItem(
  lane: LaneRow,
  task: TaskDetail,
  proof: readonly ProofRow[],
  activity: VerifyRun["activity"],
): StageItem {
  const receipt = lane.id === "checks" ? checkReceiptOf(task) : undefined
  // A check the review opens with although it is red still shows red.
  const stillRed = receipt?.commands.some(({ why }) => why !== undefined) === true
  const state = laneState(lane, stillRed)
  const at = state === "working" ? activity[lane.id] : undefined
  const result = lane.result === "" ? "" : withoutStateWord(lane.result)
  const files =
    lane.id === "checks" && state === "working"
      ? runningFiles(executingCheck(task.checkProgress))
      : undefined
  const detail: StageItemDetail = {
    ...(at?.line ? { text: at.line } : {}),
    ...(lane.id === "judge" ? { parts: pointsOf(proof) } : {}),
    ...(receipt ? { receipt } : {}),
  }
  return {
    key: `lane-${lane.id}`,
    title: TITLE[lane.id],
    state,
    ...(at?.since ? { since: at.since } : {}),
    ...(state === "working" && (lane.id === "checks" || lane.id === "scans")
      ? { word: "running" }
      : {}),
    // What it says while it runs is the row's own words; a result stands once there is one.
    gist: state === "working" ? files : `${result}${setupHint(lane.notRun ?? "")}`,
    detail: filledDetail(detail),
  }
}

/**
 * The fix round stands in the list once one began, or once everything passed without one: until then
 * nothing says whether it will be needed.
 */
function fixItem({ phase, round, lanes, activity }: VerifyRun): StageItem[] {
  const lane = lanes.find((each) => each.id === "fix")
  const ran = lane?.state === "done" || round > 1
  if (phase !== "fixing" && !ran)
    return lane?.state === "skipped"
      ? [{ key: "lane-fix", title: TITLE.fix, state: "not-needed" }]
      : []
  const working = phase === "fixing"
  const at = activity.fix
  return [
    {
      key: "lane-fix",
      title: TITLE.fix,
      state: working ? "working" : "done",
      ...(working && at?.since ? { since: at.since } : {}),
      gist: working || !lane?.result ? undefined : withoutStateWord(lane.result),
      detail: working && at?.line ? { text: at.line } : undefined,
    },
  ]
}

/** Verify's own reviewer reads the code, and its second opinion is the one Settings start. */
const OWN_REVIEWS = new Set<FactoryReviewDef["kind"]>(["code", "independent", "second-opinion"])

type NotRun = StopFacts["notRun"]

/** Verify's work that can be due without a lane that says it did not run. */
const WITHOUT_LANE = new Set<string | undefined>([BLOCK_NAMES.qlty, TITLE.second])

/** What the facts count as not run and no row names yet: a project command too, which no pass covers. */
const missedItems = (
  notRun: NotRun,
  items: readonly StageItem[],
  commands: ReadonlySet<string>,
): StageItem[] =>
  notRun
    .filter(
      ({ name }) =>
        commands.has(name) ||
        (WITHOUT_LANE.has(name) && !items.some(({ title }) => title === name)),
    )
    .map(({ name, why = "" }) => ({
      key: `not-run-${name}`,
      title: name,
      state: "not-run",
      gist: `${why}${setupHint(why)}`,
    }))

export function verifyItems(
  task: TaskDetail,
  place: FactoryPlace | null,
  proof: readonly ProofRow[],
  notRun: NotRun = [],
): StageItem[] {
  const run = verifyRun(task)
  const suite = place?.stage.suite ? checkItems(task, place) : []
  const lanes = run.lanes.filter(
    (lane) =>
      lane.id !== "fix" &&
      lane.state !== "skipped" &&
      !(suite.length > 0 && (lane.id === "checks" || lane.id === "scans")),
  )
  const security = lanes.some((lane) => lane.id === "security")
  const added = (place?.stage.parallel ?? []).filter((id) => {
    const kind = place?.run.pinnedSpec.reviews[id]?.kind
    return kind !== undefined && !OWN_REVIEWS.has(kind) && !(kind === "security" && security)
  })
  const items = [
    ...suite,
    ...lanes.map((lane) => laneItem(lane, task, proof, run.activity)),
    ...(place ? reviewItems(place, added) : []),
  ]
  const commands = new Set(
    task.verifyActivity?.projectChecks?.commands.map(({ command }) => command),
  )
  return [...items, ...missedItems(notRun, items, commands), ...fixItem(run)]
}
