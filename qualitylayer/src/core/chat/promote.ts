import { join } from "node:path"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { adoptChatPlan } from "../task/adoption.ts"
import { advance } from "../task/machine.ts"
import type { Task } from "../task/store.ts"
import { writeAgreement } from "../task/store-create.ts"
import { chatLock, currentChat } from "./documents.ts"

/** The session that chatted goes on with the task: the command that gives it the task's text. */
const TAKE = "qualitylayer task takeover"

type PromotionResult = Result<{ task: Task; then_do: string }>

/** No silence timeout: only a helper's own end permits leaving Chat. */
export async function activeChatHelpers(ctx: Ctx, task: Task): Promise<string[]> {
  const path = join(task.runtimeDir, "helpers.json")
  if (!(await ctx.fs.exists(path))) return []
  try {
    const file = JSON.parse(await ctx.fs.readFile(path))
    if (file.stage !== "chat" || !Array.isArray(file.ids))
      throw new Error("Malformed helper identity")
    if (!file.lines || typeof file.lines !== "object" || Array.isArray(file.lines))
      throw new Error("Malformed helper progress")
    if (file.ids.some((id: unknown) => typeof id !== "string"))
      throw new Error("Malformed helper ids")
    return file.ids.filter((id: string) => file.lines[id]?.done !== true)
  } catch {
    return ["unreadable Chat helper state"]
  }
}

/** Names the move that ends each running helper. */
function heldByHelpers(active: string[]): Result<never> {
  return err({
    code: "held",
    message: `A Chat helper is still running: ${active.join(", ")}. Let it finish, or stop it in your agent and record it: qualitylayer progress done --agent <id>`,
  })
}

async function applyPromotion(
  ctx: Ctx,
  current: Task,
  type: "feature" | "bugfix",
  options: { beforeAdvance?: () => void; fromSavedPlan?: boolean },
): Promise<PromotionResult> {
  const lastActive = await activeChatHelpers(ctx, current)
  if (lastActive.length) return heldByHelpers(lastActive)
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
    if (active.length) return heldByHelpers(active)
    return ctx.fs.withLock(join(current.runtimeDir, "helpers.lock"), () =>
      applyPromotion(ctx, current, type, options),
    )
  })
}
