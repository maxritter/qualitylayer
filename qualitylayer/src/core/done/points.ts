// What proves each point of Done means. A point reads proven only when a fresh reviewer passed it, a
// command QualityLayer ran is green on the code as it is, or a picture of the changed product shows it. One a
// reviewer failed takes a proof from after the fix.
// An agent's word, also as a file it brought, never does. Proof is kept with the point's words: reworded
// or renumbered, the point has none.

import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { type DonePoint, doneMeansOf } from "../docs/done-means.ts"
import { screenRows } from "../review/screens.ts"
import { ofTheBuild, type TakenOn } from "../review/taken-on.ts"
import { readStepRuns } from "../step-proof.ts"
import type { Task } from "../task/store.ts"
import type { VerdictEntry } from "../verdicts.ts"
import { leftNow, saidFixed } from "./left-open.ts"
import { filesNow, pointVerdicts, stands } from "./reviews.ts"
import { type CodeNow, codeNow, type PointRun, ranOn, readPointRuns } from "./runs.ts"

export type PointProof =
  | {
      by: "reviewer"
      verdict: "pass" | "fail" | "user"
      text: string
      evidence?: string
      /** The session that built the change read it itself: what it passes is no proof. */
      self?: true
    }
  | {
      by: "command"
      command: string
      exit: number | null
      log: string
      current: boolean
      named?: number
    }
  | { by: "picture" | "file"; file: string; current: boolean }

export type PointState = {
  point: DonePoint
  /** `shown`: only a file the agent brought, which QualityLayer did not check. */
  state: "proven" | "failed" | "shown" | "not-shown" | "yours"
  proof: PointProof[]
  /** What a reviewer failed it for, where the code changed since and nothing shows the fix yet. */
  failed?: string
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
  named: run.named ?? run.at,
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

type Ruling = Awaited<ReturnType<typeof pointVerdicts>>[number]

/** Whether the code a reviewer failed a point on is gone: the point is then shown anew, by what came after. */
async function fixedSince(ctx: Ctx, task: Task, ruled: readonly Ruling[]) {
  const failed = ruled.some(({ entry }) => entry.verdict === "fail")
  const [now, said] = failed
    ? await Promise.all([filesNow(ctx, task), saidFixed(ctx, task)])
    : [{}, new Map<unknown, number>()]
  return ({ entry, files, outcome }: Ruling): boolean =>
    entry.verdict === "fail" &&
    (!stands(entry.text, files, now) || (said.get(outcome) ?? 0) > entry.at)
}

/** Everything on record that can say something of a point. */
async function recordsOf(ctx: Ctx, task: Task) {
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
  return { now, runs, rows, left, verdicts, isFixed: await fixedSince(ctx, task, verdicts) }
}

type Records = Awaited<ReturnType<typeof recordsOf>>

/** The pictures and files that show a point, in these words. */
const shownIn = (rows: Records["rows"], now: CodeNow): PointProof[] =>
  rows.flatMap((row) =>
    row.file === null
      ? []
      : [
          {
            by: row.kind === "picture" ? "picture" : "file",
            file: row.file,
            current: shows(row, now),
          },
        ],
  )

async function pointState(
  ctx: Ctx,
  task: Task,
  point: DonePoint,
  { now, runs, rows, left, verdicts, isFixed }: Records,
): Promise<PointState> {
  const said = verdicts.findLast(({ n, outcome }) => n === point.n && outcome === point.outcome)
  const refuted = said !== undefined && isFixed(said) ? said.entry : undefined
  // What was there when the reviewer failed the point shows nothing of the fix.
  const counts = (each: { at: number; point?: number; asked?: string }): boolean =>
    each.point === point.n && each.asked === point.outcome && each.at > (refuted?.at ?? 0)
  // `done` runs a command again on moved code. Green before the fix too, it shows the fix only once named for it.
  const last = runs.findLast(({ named, ...run }) => counts({ ...run, at: named ?? run.at }))
  const proof = [
    ...(said === undefined || refuted ? [] : [reviewerProof(said.entry, said.self)]),
    ...(last ? [commandProof(last, now)] : await stepProof(ctx, task, point)),
    ...shownIn(rows.filter(counts), now),
  ]
  const open = left.get(point.outcome)
  // A command that shows the point after it was left closes it.
  const closed = open !== undefined && last?.exit === 0 && last.at > open.at
  const state = stateOf(proof)
  return {
    ...{ point, state, proof },
    ...(refuted && state === "not-shown" ? { failed: refuted.text } : {}),
    ...(open?.why && !closed ? { left: open.why } : {}),
  }
}

export async function pointStates(ctx: Ctx, task: Task): Promise<PointState[]> {
  const points = await doneMeansOf(ctx, task)
  if (points.length === 0) return []
  const records = await recordsOf(ctx, task)
  return Promise.all(points.map((point) => pointState(ctx, task, point, records)))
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
