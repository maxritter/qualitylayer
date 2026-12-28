// Verify's four stage rows and their text (`stagesText`).

import {
  LANE_STAGES,
  LANE_STATE_WORDS,
  type LaneRow,
  type LaneState,
  STATE_WORD,
  withoutStateWord,
} from "./lane-defs.ts"

/**
 * One stage of Verify as the people's file lists it under *Checks*: `1. Checks and security · …`,
 * its state and a few words of result. The fourth, the recheck, belongs to no lane: it is the
 * independent review run again after a fix round.
 */
export type StageRow = { n: number; name: string; state: LaneState; result: string }

function judgeStageState(judge: LaneRow, second: LaneRow | undefined): LaneState {
  if (judge.state === "fail") return "fail"
  if (judge.state === "running" || second?.state === "running") return "running"
  return judge.state
}

function defaultStageState(own: readonly LaneRow[], ran: readonly LaneRow[]): LaneState {
  if (own.some((lane) => lane.state === "fail")) return "fail"
  if (own.some((lane) => lane.state === "running")) return "running"
  if (ran.length === 0 && own.length > 0) return "skipped"
  return ran.length > 0 && ran.every((lane) => lane.state === "done") ? "done" : "waiting"
}

function stageState(own: readonly LaneRow[], ran: readonly LaneRow[]): LaneState {
  // The second opinion is advisory beside the independent judge: its timeout or failure must not
  // mark the Independent review stage failed while the judge is running, waiting, or passed.
  const judge = own.find((lane) => lane.id === "judge")
  return judge !== undefined && judge.state !== "skipped"
    ? judgeStageState(
        judge,
        own.find((lane) => lane.id === "second"),
      )
    : defaultStageState(own, ran)
}

/** What a lane found, or why it did not run; a result that is only its state adds nothing. */
function factOf({ result }: LaneRow): string[] {
  const fact = withoutStateWord(result)
  return fact === "" || LANE_STATE_WORDS.includes(fact) ? [] : [fact]
}

/** The stages of `LANE_STAGES`, numbered, from the lanes and the recheck's own state. */
export function stageRows(
  lanes: readonly LaneRow[],
  recheck: { state: LaneState; result: string },
): StageRow[] {
  return LANE_STAGES.map((stage, index): StageRow => {
    const n = index + 1
    if (stage.lanes.length === 0) return { n, name: stage.name, ...recheck }
    const own = lanes.filter((lane) => stage.lanes.includes(lane.id))
    const ran = own.filter((lane) => lane.state !== "skipped")
    // A stage of which nothing ran says why instead.
    const facts = (ran.length > 0 ? ran : own).flatMap(factOf)
    return { n, name: stage.name, state: stageState(own, ran), result: facts.join(", ") }
  })
}

const NOT_NEEDED = "not needed"
/** A person switched it off: that it did not run is said, never that nothing needed it. */
const SWITCHED_OFF = /\boff in Settings\b/

/** `Not needed`, with the reason where there is one; `Not run` for a check that is off. */
function skippedDetail(reason: string): string {
  if (SWITCHED_OFF.test(reason)) return `Not run · ${reason}`
  return reason === "" || reason === NOT_NEEDED ? "Not needed" : `Not needed · ${reason}`
}

/** The words after a stage's name: its state when it is not done, then its facts. */
function stageDetail(row: StageRow): string {
  if (row.state === "skipped") return skippedDetail(row.result)
  const word = row.state === "done" ? "" : STATE_WORD[row.state]
  return [word, row.result].filter((part) => part !== "").join(" · ") || "done"
}

/** The grammar of a `ql:stages` text: one numbered line per stage, `1. Name · result`. */
export const stagesText = (rows: readonly StageRow[]): string =>
  rows.map((row) => `${row.n}. ${row.name} · ${stageDetail(row)}`).join("\n")
