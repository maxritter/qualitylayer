// What a factory adds to Verify holds the person's page like the project checks do: its suite and
// its required reviews. The reply names what is open and hands out the reviewers still missing.

import { type Ctx, ok, type Result } from "../../ctx.ts"
import { addedReviewers, openFactoryItems } from "../factory-runtime/verify-stage.ts"
import { staff } from "../helper-staff.ts"
import { startHelpers } from "../helpers.ts"
import { agentItem } from "../open-items.ts"
import type { Task } from "../task/store.ts"
import { taskFlow } from "../task-flow.ts"
import { helperFields } from "./plan.ts"
import { base, flowFields, type NextPayload } from "./shared.ts"

/** What the factory's Verify still waits for; empty for a task whose factory adds nothing. */
export async function factoryOpen(ctx: Ctx, task: Task) {
  return openFactoryItems(ctx, task, (await taskFlow(ctx, task)).flow.security)
}

/** Null when the factory adds nothing, or everything it adds is settled on this code. */
export async function factoryGate(ctx: Ctx, task: Task): Promise<Result<NextPayload> | null> {
  const flow = await taskFlow(ctx, task)
  const open = await openFactoryItems(ctx, task, flow.flow.security)
  if (open.length === 0) return null
  const reviewers = await staff(ctx, await addedReviewers(ctx, task, flow.flow.security))
  await startHelpers(ctx, task, reviewers.on)
  return ok(
    base(task, {
      phase: "verify",
      message: `The page turns to the person once this is settled:\n${open.map(({ text, said }) => `- ${said?.lead ?? text}`).join("\n")}`,
      open_items: open.map(agentItem),
      ...(reviewers.off ? { instructions: reviewers.off } : {}),
      ...helperFields(reviewers.on),
      ...flowFields(flow),
      then_do: "qualitylayer verify judge",
    }),
  )
}
