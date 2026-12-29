import { join } from "node:path"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { adoptChatPlan } from "../task/adoption.ts"
import { advance } from "../task/machine.ts"
import type { Task } from "../task/store.ts"
import { writeAgreement } from "../task/store-create.ts"
import { activeChatHelpers, heldByChatHelpers } from "./build.ts"
import { chatLock, currentChat } from "./documents.ts"

/** The session that chatted goes on with the task: the command that gives it the task's text. */
const TAKE = "qualitylayer task takeover"

type PromotionResult = Result<{ task: Task; then_do: string }>

function heldByActiveSlices(active: string[]): Result<never> {
  return err({ code: "held", message: heldByChatHelpers(active) })
}

async function applyPromotion(
  ctx: Ctx,
  current: Task,
  type: "feature" | "bugfix",
  options: { beforeAdvance?: () => void; fromSavedPlan?: boolean },
): Promise<PromotionResult> {
  const lastActive = await activeChatHelpers(ctx, current)
  if (lastActive.length) return heldByActiveSlices(lastActive)
  // From the saved plan: the Plan maps it as the person's own plan.
  if (options.fromSavedPlan) {
    const adopted = await adoptChatPlan(ctx, current, type, {
      beforeAdvance: options.beforeAdvance,
    })
    return adopted.ok
      ? ok({
          task: adopted.data,
          then_do: TAKE,
        })
      : adopted
  }
  options.beforeAdvance?.()
  const advanced = await advance(ctx, current, "workflow_started", {
    type,
    effect: async (updated) => ok(await writeAgreement(ctx, updated)),
  })
  return advanced.ok
    ? ok({
        task: advanced.data,
        then_do: TAKE,
      })
    : advanced
}

export async function promoteChat(
  ctx: Ctx,
  task: Task,
  type: "feature" | "bugfix",
  /** `fromSavedPlan`: start at the Plan, keeping chat-plan.md as the original (task/adoption.ts). */
  options: { beforeAdvance?: () => void; fromSavedPlan?: boolean } = {},
): Promise<PromotionResult> {
  if (type !== "feature" && type !== "bugfix")
    return err({ code: "bad_args", message: "Choose feature or bugfix" })
  return ctx.fs.withLock(chatLock(task), async () => {
    const current = await currentChat(ctx, task)
    if (!current) return err({ code: "bad_args", message: "This task is no longer a Chat" })
    const active = await activeChatHelpers(ctx, current)
    if (active.length) return heldByActiveSlices(active)
    return ctx.fs.withLock(join(current.runtimeDir, "helpers.lock"), () =>
      applyPromotion(ctx, current, type, options),
    )
  })
}
