// What proves each point of Done means. A point reads proven only when a fresh reviewer passed it, a
// command QualityLayer ran is green on the code as it is, or a picture of the product shows it. An
// agent's word, also as a file it brought, never does. Proof is kept with the point's words: reworded
// or renumbered, the point has none.

import { type Ctx, err, type Result } from "../../ctx.ts"
import { type DonePoint, doneMeansOf } from "../docs/done-means.ts"
import type { Task } from "../task/store.ts"

export type PointProof =
  | { by: "reviewer"; verdict: "pass" | "fail" | "user"; text: string; evidence?: string }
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

export async function pointStates(ctx: Ctx, task: Task): Promise<PointState[]> {
  return (await doneMeansOf(ctx, task)).map((point) => ({ point, state: "not-shown", proof: [] }))
}

/** Run `command` in the checkout and keep its result as the proof of point `n`. */
export async function provePoint(
  _ctx: Ctx,
  _task: Task,
  _n: number,
  _command: string,
): Promise<Result<PointProof>> {
  return err({ code: "bad_args", message: "not built yet" })
}
