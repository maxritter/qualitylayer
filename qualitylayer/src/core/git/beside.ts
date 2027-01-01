// What lies in the checkout from other sessions and from before the task. It is no part of the change, and a
// command runs with it all the same. So a result is taken for a later call only while that is as it was;
// what the current call found counts whatever others save.

import { createHash } from "node:crypto"
import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { byCode } from "../code-order.ts"
import type { Task } from "../task/store.ts"
import { fileRevision } from "./entry-revision.ts"
import { foreignFiles } from "./task-change.ts"

/** Those files with what each holds now. */
export async function besideDigest(ctx: Ctx, task: Task): Promise<string> {
  const held: [string, string][] = []
  for (const path of (await foreignFiles(ctx, task)).sort(byCode))
    held.push([path, await fileRevision(ctx, join(task.repoRoot, path))])
  return createHash("sha256").update(JSON.stringify(held)).digest("hex")
}

/** What a run is recorded beside; empty where that moved meanwhile, which no later call is beside. */
export const ranBeside = (before: string, after: string | undefined): string =>
  before === after ? before : ""
