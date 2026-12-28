// Build summary, Verify summary, and recheck stage builders for step records.

import type { BuildLog } from "../docs/build-log.ts"
import type { readEvents, Task } from "../task/store.ts"
import { type LaneRow, type LaneState, laneNameOf, summaryText } from "./lanes.ts"
import { joined, plural, pointsWord, provenFacts, spent } from "./records-format.ts"
import type { ProofRow, SliceRow } from "./render.ts"

type TaskEvent = Awaited<ReturnType<typeof readEvents>>[number]

type VerificationRun = BuildLog["verification"][number]

function buildStateLine(input: {
  stage: Task["stage"]
  done: number
  startedAt: number | null
  builtAt: number | undefined
  now: number
  when: (ms: number) => string
}): string {
  const { stage, done, startedAt, builtAt, now, when } = input
  if (done === 0 && startedAt === null) return "The build has not started."
  if (stage === "implement") {
    return startedAt !== null
      ? `Building now: started ${when(startedAt)}, ${spent(now - startedAt)} so far.`
      : "Building now."
  }
  if (startedAt !== null && builtAt !== undefined && builtAt >= startedAt) {
    return `Built ${when(startedAt)} to ${when(builtAt).replace(/^.*, /, "")} · ${spent(builtAt - startedAt)}.`
  }
  return startedAt !== null ? `Built: started ${when(startedAt)}.` : "Built."
}

export function buildSummaryText(input: {
  task: Task
  slices: readonly SliceRow[]
  events: readonly TaskEvent[]
  now: number
  when: (ms: number) => string
}): string {
  if (input.slices.length === 0) return "The build has not started."
  const startedAt =
    (input.events.find((e) => e.event === "build_log_created")?.ts as number | undefined) ?? null
  // The build ends where the task first leaves Implement for Verify.
  const builtAt = input.events.find((e) => e.from === "implement" && e.to === "verify")?.ts as
    | number
    | undefined
  const tasks = input.slices.reduce((n, s) => n + s.tasks, 0)
  const done = input.slices.reduce((n, s) => n + s.checked, 0)
  const doneSlices = input.slices.filter((s) => s.now === "done").length
  return summaryText(
    [
      `${done} of ${plural(tasks, "task")}`,
      `${doneSlices} of ${plural(input.slices.length, "slice")}`,
    ],
    buildStateLine({
      stage: input.task.stage,
      done,
      startedAt,
      builtAt,
      now: input.now,
      when: input.when,
    }),
  )
}

function reviewedStateLine(input: {
  events: readonly TaskEvent[]
  round: number
  solo: boolean
  when: (ms: number) => string
}): string {
  // The build session's own review is a review round, not a judge run: the fresh judge's runs are
  // what the budget counts, so a session judgment never claims one.
  const runWords = input.solo
    ? plural(input.round, "review round")
    : plural(input.round, "judge run")
  // Verify turns to the person only on a pass, so a task they review was verified: when it started
  // and when it passed.
  const start = input.events.find((e) => e.to === "verify")?.ts as number | undefined
  const end = input.events.findLast((e) => e.event === "verify_result" && e.passed === true)?.ts as
    | number
    | undefined
  return start !== undefined && end !== undefined
    ? `Verified ${input.when(start)} to ${input.when(end)} after ${runWords}.`
    : `Passed after ${runWords}.`
}

function activeVerifyStateLine(input: {
  laneRows: readonly LaneRow[]
  qualityDone: boolean
  round: number
  roundCount: number
}): string {
  const failed = input.laneRows.filter((lane) => lane.state === "fail" && lane.id !== "second")
  if (failed.length > 0) {
    return `${joined(failed.map((lane) => laneNameOf(lane.id)))} failed; the fix round follows.`
  }
  const running = input.laneRows.find((lane) => lane.state === "running")
  if (running !== undefined) return `${laneNameOf(running.id)} is running.`
  if (input.round > 0) {
    return `Round ${input.round + 1}: checking after ${plural(input.roundCount, "fix round")}.`
  }
  if (!input.qualityDone) return "The security review reads the change beside the checks."
  return input.laneRows.find((lane) => lane.id === "checks")?.state === "done"
    ? "The independent review is next."
    : "Project checks and independent review are next."
}

export function verifySummaryText(input: {
  reviewing: boolean
  events: readonly TaskEvent[]
  laneRows: readonly LaneRow[]
  qualityDone: boolean
  round: number
  roundCount: number
  solo: boolean
  effective: VerificationRun | null
  proof: readonly ProofRow[]
  proofPassed: number
  when: (ms: number) => string
}): string {
  const state = input.reviewing ? reviewedStateLine(input) : activeVerifyStateLine(input)
  const counts: string[] = []
  if (input.proof.length > 0) {
    if (input.effective === null) {
      const finished = input.laneRows.filter((l) => l.id !== "fix" && l.state === "done").length
      const total = input.laneRows.filter((l) => l.id !== "fix" && l.state !== "skipped").length
      counts.push(`${finished} of ${total} checks finished`)
    } else {
      counts.push(`${input.proofPassed} of ${pointsWord(input.proof.length)} proven`)
    }
  }
  if (input.roundCount > 0) counts.push(plural(input.roundCount, "fix round"))
  return summaryText(counts, state)
}

/** The recheck is the independent review run again after a fix round. */
export function recheckStage(input: {
  roundCount: number
  reviewing: boolean
  effective: VerificationRun | null
  proofCount: number
  proofPassed: number
  proofJudged: number
}): { state: LaneState; result: string } {
  let state: LaneState
  if (input.roundCount === 0) {
    state = input.reviewing || input.effective?.result === "pass" ? "skipped" : "waiting"
  } else if (input.effective === null) {
    state = "waiting"
  } else if (input.effective.result === "pass") {
    state = "done"
  } else {
    state = input.effective.result === "fail" ? "fail" : "running"
  }
  let result = ""
  if (state === "skipped") result = "not needed"
  else if (state === "waiting") result = "after a fix round"
  else if (input.effective !== null && input.proofCount > 0)
    result = provenFacts(input.effective, input).join(" · ")
  return { state, result }
}
