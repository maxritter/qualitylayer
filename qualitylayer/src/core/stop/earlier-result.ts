// Until version 17: the result 16.0 wrote as 03-verify.md, once this version checked the change.

import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { agentFileOf, RECORDS_DIR } from "../docs/names.ts"
import type { Task } from "../task/store.ts"
import { provenHere } from "../verification.ts"

/** Whether 16.0's `text`, with its agents' file beside it, may make room: it is kept under records/, once. */
export async function keptEarlier(ctx: Ctx, task: Task, text: string): Promise<boolean> {
  const kept = join(task.dir, RECORDS_DIR, "verify-16.0.md")
  const theirs = await ctx.fs.exists(join(task.dir, agentFileOf("verify")))
  if (!theirs || (await ctx.fs.exists(kept)) || !(await provenHere(ctx, task))) return false
  await ctx.fs.mkdir(join(task.dir, RECORDS_DIR))
  await ctx.fs.writeFile(kept, text)
  return true
}
