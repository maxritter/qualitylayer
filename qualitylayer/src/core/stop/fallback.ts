// The result without a page of its own: the approved page, or the Plan's text, with the pictures of the
// running product.

import type { Ctx } from "../../ctx.ts"
import type { Task } from "../task/store.ts"

export async function resultFallback(_ctx: Ctx, _task: Task): Promise<{ html: string } | null> {
  return null
}
