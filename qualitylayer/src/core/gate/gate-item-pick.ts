import { type Ctx, ok, type Result } from "../../ctx.ts"
import { recordAttestation } from "../attestations.ts"
import { flattenItems, type Item, targetOf } from "../items.ts"
import { taskItems } from "../task/items.ts"
import type { Task } from "../task/store.ts"
import { putItemAnswer } from "./comments.ts"
import type { GatePickInput } from "./gate-apply-pick.ts"
import { CONFIRMED, NOT_YET } from "./gate-chat.ts"
import { CONFIRM_ITEM, type GateFile, same } from "./gate-types.ts"

async function applyConfirmPick(
  ctx: Ctx,
  task: Task,
  found: Item,
  input: GatePickInput,
): Promise<Result<"recorded" | "refused">> {
  const { item, pick } = input
  if (same(pick, NOT_YET)) return ok("recorded")
  if (!item?.startsWith(CONFIRM_ITEM)) return ok("refused")
  if (!same(pick, CONFIRMED)) {
    await putItemAnswer(ctx, task, found, { kind: "record", note: pick, at: ctx.clock.now() })
    return ok("recorded")
  }
  const attested = await recordAttestation(ctx, task, {
    item: item.slice(CONFIRM_ITEM.length),
    text: input.notes?.trim() || `Confirmed in the ${input.by === "chat" ? "chat" : "App"}`,
    by: "you",
  })
  return ok(attested.ok ? "recorded" : "refused")
}

export async function applyItemPick(
  ctx: Ctx,
  task: Task,
  gate: GateFile,
  input: GatePickInput,
): Promise<Result<"recorded" | "refused">> {
  const found = flattenItems(await taskItems(ctx, task, gate)).find(
    (i) => i.id === input.item && i.kind === "confirm",
  )
  if (found === undefined || targetOf(found.step) !== gate.target) return ok("refused")
  return applyConfirmPick(ctx, task, found, input)
}
