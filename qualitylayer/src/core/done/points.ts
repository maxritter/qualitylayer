// What proves each point of Done means. A point reads proven only when a fresh reviewer passed it, a
// command QualityLayer ran is green on the code as it is, or a picture of the changed product shows it.
// An agent's word, also as a file it brought, never does. Proof is kept with the point's words: reworded
// or renumbered, the point has none.

import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { type CommandRunner, shellRunner } from "../checks.ts"
import { type DonePoint, doneMeansOf } from "../docs/done-means.ts"
import { besideChange } from "../git/task-change.ts"
import { screenRows } from "../review/screens.ts"
import { ofTheBuild, type TakenOn } from "../review/taken-on.ts"
import { readStepRuns } from "../step-proof.ts"
import type { Task } from "../task/store.ts"
import type { VerdictEntry } from "../verdicts.ts"
import { leftNow } from "./left-open.ts"
import { pointVerdicts } from "./reviews.ts"
import {
  type Attempt,
  attempt,
  type CodeNow,
  codeNow,
  keepOutput,
  type PointRun,
  ranOn,
  readPointRuns,
  savePointRun,
} from "./runs.ts"

export type PointProof =
  | {
      by: "reviewer"
      verdict: "pass" | "fail" | "user"
      text: string
      evidence?: string
      /** The session that built the change read it itself: what it passes is no proof. */
      self?: true
    }
  | { by: "command"; command: string; exit: number | null; log: string; current: boolean }
  | { by: "picture" | "file"; file: string; current: boolean }

export type PointState = {
  point: DonePoint
  /** `shown`: only a file the agent brought, which QualityLayer did not check. */
  state: "proven" | "failed" | "shown" | "not-shown" | "yours"
  proof: PointProof[]
  /** Why it was left without proof. */
  left?: string
}

const reviewerProof = ({ verdict, text, evidence }: VerdictEntry, self: boolean): PointProof => ({
  by: "reviewer",
  verdict: verdict === "pass" || verdict === "user" ? verdict : "fail",
  text,
  ...(evidence !== undefined ? { evidence } : {}),
  ...(self ? { self } : {}),
})

/** Whether a picture or a file shows the code as it is; an earlier one still counts, and says so. */
const shows = ({ buildRevision, content }: TakenOn, now: CodeNow): boolean =>
  buildRevision === now.revision || (content !== undefined && content === now.content)

/** The command that proves a point, as it last ran. */
const commandProof = (run: PointRun, now: CodeNow): PointProof => ({
  by: "command",
  command: run.command,
  exit: run.exit,
  log: run.log,
  current: ranOn(run, now),
})

/**
 * Until version 17: 16.0 proved the steps of a point, each by a command of its own. Together they prove
 * the point; they ran on a record of the code this version does not read, so they run once more.
 */
async function stepProof(ctx: Ctx, task: Task, { steps = [] }: DonePoint): Promise<PointProof[]> {
  if (steps.length === 0) return []
  const latest = new Map((await readStepRuns(ctx, task)).map((run) => [run.step, run]))
  const runs = steps.flatMap((id) => latest.get(id) ?? [])
  const last = runs.at(-1)
  if (runs.length < steps.length || last === undefined) return []
  const command = [...new Set(runs.map((run) => run.command))].join(" && ")
  return [{ by: "command", command, exit: last.exit, log: last.log, current: false }]
}

function stateOf(proof: readonly PointProof[]): PointState["state"] {
  const ruled = proof.find((each) => each.by === "reviewer")
  if (ruled?.verdict === "fail") return "failed"
  const ran = proof.find((each) => each.by === "command")
  if (ran?.current && ran.exit !== 0) return "failed"
  const passed = ruled?.verdict === "pass" && !ruled.self
  if (passed || ran?.current || proof.some(({ by }) => by === "picture")) return "proven"
  if (ruled?.verdict === "user") return "yours"
  return proof.some(({ by }) => by === "file") ? "shown" : "not-shown"
}

export async function pointStates(ctx: Ctx, task: Task): Promise<PointState[]> {
  const points = await doneMeansOf(ctx, task)
  if (points.length === 0) return []
  const [now, runs, rows, left, verdicts] = await Promise.all([
    codeNow(ctx, task),
    readPointRuns(ctx, task),
    screenRows(ctx, task).then((all) =>
      ofTheBuild(
        ctx,
        task,
        all.filter((row) => row.point !== undefined),
      ),
    ),
    leftNow(ctx, task),
    pointVerdicts(ctx, task),
  ])
  return Promise.all(
    points.map(async (point): Promise<PointState> => {
      const last = runs.findLast((run) => run.point === point.n && run.asked === point.outcome)
      const files = rows.flatMap((row): PointProof[] =>
        row.point === point.n && row.asked === point.outcome && row.file !== null
          ? [
              {
                by: row.kind === "picture" ? "picture" : "file",
                file: row.file,
                current: shows(row, now),
              },
            ]
          : [],
      )
      const ruled = verdicts.findLast(
        ({ n, outcome }) => n === point.n && outcome === point.outcome,
      )
      const proof = [
        ...(ruled === undefined ? [] : [reviewerProof(ruled.entry, ruled.self)]),
        ...(last ? [commandProof(last, now)] : await stepProof(ctx, task, point)),
        ...files,
      ]
      const open = left.get(point.outcome)
      // A command that shows the point after it was left closes it.
      const closed = open !== undefined && last?.exit === 0 && last.at > open.at
      const why = closed ? undefined : open?.why
      return { point, state: stateOf(proof), proof, ...(why ? { left: why } : {}) }
    }),
  )
}

/** The point of Done means with this number, or what there is instead. */
export async function pointNamed(ctx: Ctx, task: Task, n: number): Promise<Result<DonePoint>> {
  const points = await doneMeansOf(ctx, task)
  const point = points.find((each) => each.n === n)
  if (point !== undefined) return ok(point)
  const known = points.map((each) => each.n).join(", ")
  return err({
    code: "bad_args",
    message:
      points.length === 0
        ? "The Plan has no numbered Done means sentence to prove."
        : `Done means has no point ${n}. It has ${known}.`,
  })
}

/** Keep a finished run as the proof of a point. */
export async function recordPoint(
  ctx: Ctx,
  task: Task,
  point: DonePoint,
  command: string,
  { ran, on }: Attempt,
): Promise<PointProof> {
  const log = await keepOutput(ctx, task, `point-${point.n}`, command, ran)
  const at = ctx.clock.now()
  const beside = await besideChange(ctx, task)
  const run = { point: point.n, asked: point.outcome, command, exit: ran.exit, at, log, ...on }
  await savePointRun(ctx, task, { ...run, ...(beside.length > 0 ? { beside } : {}) })
  return { by: "command", command, exit: ran.exit, log, current: ranOn(on, on) }
}

/** Run `command` in the checkout and keep its result as the proof of point `n`. */
export async function provePoint(
  ctx: Ctx,
  task: Task,
  n: number,
  command: string,
  runner: CommandRunner = shellRunner,
): Promise<Result<PointProof>> {
  const point = await pointNamed(ctx, task, n)
  if (!point.ok) return point
  const done = await attempt(ctx, task, command, runner)
  return ok(await recordPoint(ctx, task, point.data, command, done))
}
