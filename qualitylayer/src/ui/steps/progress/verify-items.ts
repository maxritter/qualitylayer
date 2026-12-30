// Verify as rows: the checks and the reviewers it runs. Under a
// factory with checks of its own, those stand in place of Verify's one row for them. Nothing here
// invents progress: a row works only while a helper, a running check or the session's report says so.

import { BLOCK_NAMES } from "../../../core/factory/block-names.ts"
import type { VerifyLaneId } from "../../../core/flow.ts"
import { type LaneRow, type LaneState, withoutStateWord } from "../../../core/pages/lanes.ts"
import type { StopFacts } from "../../../core/stop/types.ts"
import type { FactoryReviewDef } from "../../../factory-contracts.ts"
import type { TaskDetail } from "../../api.ts"
import { personVerify } from "../../model.ts"
import {
  checkReceiptOf,
  excusedChecks,
  executingCheck,
  failedChecks,
  projectCheckWords,
} from "../verify/checks.ts"
import { filledDetail, type StageItem, type StageItemDetail, type StageItemState } from "./items.ts"
import type { FactoryPlace } from "./place.ts"
import { reviewItems } from "./record-items.ts"
import { checkItems, runningFiles } from "./suite-items.ts"
import { applyProjectReceipt, collectVerifyActivity } from "./verify-activity.ts"

/** Until version 17: a 16.0 task kept its fix round as a lane, which no row shows. */
type Lane = Exclude<VerifyLaneId, "fix">

const TITLE: Record<Lane, string> = {
  checks: "Project checks",
  scans: "Security scans",
  security: "Security review",
  judge: "Independent review",
  second: "Second opinion",
}

const LANE: Record<LaneState, StageItemState> = {
  waiting: "waiting",
  running: "working",
  done: "done",
  fail: "failed",
  you: "waiting",
  skipped: "not-needed",
}

/** What brings back a check whose tool is missing. */
const setupHint = (why = ""): string =>
  why.includes("not installed") ? "`qualitylayer quality setup` installs what is missing." : ""

type LaneOf = LaneRow & { id: Lane }

const isShown = (lane: LaneRow): lane is LaneOf => lane.id !== "fix" && lane.state !== "skipped"

/** What Verify's records say is going on, before it is drawn. */
function lanesNow(task: TaskDetail) {
  const active = task.stage === "verify" && !personVerify(task)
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
  const activity = collectVerifyActivity(task, lanes, active)
  return { lanes: lanes.filter(isShown), activity }
}

function laneState(lane: LaneRow, stillRed: boolean): StageItemState {
  if (lane.state === "done" && stillRed) return "failed"
  return lane.state === "done" && lane.notRun ? "not-run" : LANE[lane.state]
}

function laneItem(
  lane: LaneOf,
  task: TaskDetail,
  activity: ReturnType<typeof collectVerifyActivity>,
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
  const text = at?.line ?? lane.found?.join("\n\n") ?? setupHint(lane.notRun)
  const detail: StageItemDetail = {
    ...(text ? { text } : {}),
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
    gist: state === "working" ? files : result.replace(/ scans? not run:/, ""),
    detail: filledDetail(detail),
  }
}

/** Verify's own reviewer reads the code, and its second opinion is the one Settings start. */
const OWN_REVIEWS = new Set<FactoryReviewDef["kind"]>(["code", "independent", "second-opinion"])

type NotRun = StopFacts["notRun"]

/** Verify's work that can be due without a lane that says it did not run. */
const WITHOUT_LANE = new Set<string | undefined>([
  BLOCK_NAMES.qlty,
  TITLE.second,
  "Check changed by the agent",
])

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
      gist: why,
      detail: filledDetail({ text: setupHint(why) }),
    }))

export function verifyItems(
  task: TaskDetail,
  place: FactoryPlace | null,
  notRun: NotRun = [],
): StageItem[] {
  const run = lanesNow(task)
  const suite = place?.stage.suite ? checkItems(task, place) : []
  const lanes = run.lanes.filter(
    (lane) => !(suite.length > 0 && (lane.id === "checks" || lane.id === "scans")),
  )
  const security = lanes.some((lane) => lane.id === "security")
  const added = (place?.stage.parallel ?? []).filter((id) => {
    const kind = place?.run.pinnedSpec.reviews[id]?.kind
    return kind !== undefined && !OWN_REVIEWS.has(kind) && !(kind === "security" && security)
  })
  const items = [
    ...suite,
    ...lanes.map((lane) => laneItem(lane, task, run.activity)),
    ...(place ? reviewItems(task, place, added) : []),
  ]
  const commands = new Set(
    task.verifyActivity?.projectChecks?.commands.map(({ command }) => command),
  )
  // While the checks run nothing of theirs can have been missed yet.
  const checking = items.some(
    ({ key, state }) => key === "lane-checks" && (state === "waiting" || state === "working"),
  )
  return checking ? items : [...items, ...missedItems(notRun, items, commands)]
}
