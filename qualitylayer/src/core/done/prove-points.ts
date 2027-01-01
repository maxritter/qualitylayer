// Commands that prove points of Done means: run now, or named for `done`, which runs them with the checks.

import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { type CommandRunner, shellRunner } from "../checks.ts"
import type { DonePoint } from "../docs/done-means.ts"
import { besideChange } from "../git/task-change.ts"
import type { Task } from "../task/store.ts"
import { type PointProof, pointNamed } from "./points.ts"
import { type Attempt, attempt, keepNotRun, keepOutput, ranOn, savePointRun } from "./runs.ts"
import type { PointCommand } from "./types.ts"

/** Keep a finished run as the proof of a point. */
export async function recordPoint(
  ctx: Ctx,
  task: Task,
  point: DonePoint,
  { command, named }: { command: string; named?: number | undefined },
  { ran, on }: Attempt,
): Promise<PointProof> {
  const log = await keepOutput(ctx, task, `point-${point.n}`, command, ran)
  const at = ctx.clock.now()
  const beside = await besideChange(ctx, task)
  const run = { point: point.n, asked: point.outcome, command, exit: ran.exit, at, log, ...on }
  await savePointRun(ctx, task, {
    ...run,
    ...(named === undefined ? {} : { named }),
    ...(beside.length > 0 ? { beside } : {}),
  })
  return { by: "command", command, exit: ran.exit, log, current: ranOn(on, on) }
}

async function pointsNamed(
  ctx: Ctx,
  task: Task,
  numbers: readonly number[],
): Promise<Result<DonePoint[]>> {
  const found: DonePoint[] = []
  for (const n of numbers) {
    const point = await pointNamed(ctx, task, n)
    if (!point.ok) return point
    found.push(point.data)
  }
  return ok(found)
}

/** Run `command` once in the checkout and keep its result as the proof of each of these points. */
export async function provePoints(
  ctx: Ctx,
  task: Task,
  { points: numbers, command }: PointCommand,
  runner: CommandRunner = shellRunner,
): Promise<Result<PointProof>> {
  const points = await pointsNamed(ctx, task, numbers)
  if (!points.ok) return points
  const done = await attempt(ctx, task, command, runner)
  let proof: PointProof | undefined
  for (const point of points.data) proof = await recordPoint(ctx, task, point, { command }, done)
  return proof ? ok(proof) : err({ code: "bad_args", message: "Name the point it proves." })
}

/** Names the commands that prove these points; `done` runs each with the checks, as it does one it ran before. */
export async function provesWith(
  ctx: Ctx,
  task: Task,
  given: readonly PointCommand[] = [],
): Promise<Result<unknown>> {
  // What the person approved keeps the proof they saw.
  if (task.stage === "shipped") return ok(0)
  const all = await Promise.all(given.map(({ points }) => pointsNamed(ctx, task, points)))
  const wrong = all.find((points) => !points.ok)
  if (wrong) return wrong
  for (const [at, { command }] of given.entries()) {
    const points = all[at]?.ok ? all[at].data : []
    for (const { n: point, outcome: asked } of points) {
      const log = await keepNotRun(ctx, task, `point-${point}`, command)
      const on = { revision: null, code: null, content: null }
      await savePointRun(ctx, task, {
        ...{ point, asked, command, exit: null, at: ctx.clock.now(), log },
        ...on,
      })
    }
  }
  return ok(given.length)
}
