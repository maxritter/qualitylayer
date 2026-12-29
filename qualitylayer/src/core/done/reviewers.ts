// Who reads the change, by one rule, and what came back.

import { type Ctx, err, type Result } from "../../ctx.ts"
import { type Iteration, readBuildRecord } from "../docs/build-log.ts"
import type { Task } from "../task/store.ts"
import type { Handout, MissingItem } from "./types.ts"

export type Seat = "independent" | "security" | "second-opinion" | `factory:${string}`

export async function reviewersDue(
  _ctx: Ctx,
  _task: Task,
): Promise<{ seats: Seat[]; why: string }> {
  return { seats: [], why: "" }
}

export async function handOut(
  _ctx: Ctx,
  _task: Task,
  _seats: readonly Seat[],
): Promise<Result<Handout[]>> {
  return err({ code: "bad_args", message: "not built yet" })
}

export async function reviewState(
  _ctx: Ctx,
  _task: Task,
): Promise<{ atWork: string[]; open: MissingItem[]; settled: Seat[] }> {
  return { atWork: [], open: [], settled: [] }
}

/** Every round the reviewers recorded, oldest first. */
export async function readRounds(ctx: Ctx, task: Task): Promise<Iteration[]> {
  return (await readBuildRecord(ctx, task)).verification
}
